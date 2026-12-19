import { getSessionUser } from './_auth.js';
import { isAdmin } from './_admin.js';
import { rateLimit } from './_ratelimit.js';

// Linshdee Support (Dec 19 2026, migrations/026_support.sql): one inbox for
// questions, help listing a place, ownership claims ("this is mine") and
// photo takedowns. A ticket-style thread, not live chat: messages arrive
// when the screen polls or reopens, and unread flags drive the badges.
//
// GET  /api/support              -> your threads (newest first)
// GET  /api/support?count=1      -> { unread, admin? } for the badges
// GET  /api/support?thread=ID    -> one thread + its messages, marked read
//      &admin=1                     (admin view of anyone's thread)
// GET  /api/support?all=1        -> every thread, admin only
// POST { action: 'new', topic, body, venue_id?, email? }
//      signed in, or signed out with an email (the "Message us" form —
//      Kar answers those by email, they can't see replies in the app)
// POST { action: 'reply', thread_id, body, as_admin? }
// POST { action: 'close' | 'reopen', thread_id }       admin only
const TOPICS = new Set(['question', 'listing', 'claim', 'photo', 'problem', 'other']);
const MAX_BODY = 2000;
const MAX_OPEN_THREADS = 10;
const MAX_MESSAGES = 200;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const json = (b, status = 200) => Response.json(b, { status, headers: { 'Cache-Control': 'no-store' } });
const cleanBody = s => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').trim() : '');

async function threadFor(db, id) {
  return db.prepare('SELECT * FROM support_threads WHERE id = ?').bind(Number(id) || 0).first();
}

export async function onRequest(context) {
  const db = context.env.DB;
  try {
    const user = await getSessionUser(context);
    const admin = isAdmin(context, user);
    const req = context.request;

    if (req.method === 'GET') {
      const p = new URL(req.url).searchParams;
      if (p.has('count')) {
        if (!user) return json({ ok: true, unread: 0 });
        const mine = await db.prepare('SELECT COUNT(*) AS c FROM support_threads WHERE user_id = ? AND user_unread = 1').bind(user.id).first();
        const out = { ok: true, unread: mine?.c || 0 };
        if (admin) {
          const a = await db.prepare(
            `SELECT (SELECT COUNT(*) FROM support_threads WHERE admin_unread = 1) AS inbox,
                    (SELECT COUNT(*) FROM venues WHERE pin_status = 'pending') AS review,
                    (SELECT COUNT(*) FROM venues WHERE pin_status = 'listed') AS listed`).first();
          out.admin = { inbox: a?.inbox || 0, review: a?.review || 0, listed: a?.listed || 0 };
        }
        return json(out);
      }
      if (!user) return json({ ok: false, need_auth: true }, 401);

      if (p.has('thread')) {
        const t = await threadFor(db, p.get('thread'));
        const asAdmin = admin && p.get('admin') === '1';
        if (!t || (!asAdmin && t.user_id !== user.id)) return json({ ok: false, error: 'not found' }, 404);
        const msgs = (await db.prepare(
          'SELECT id, from_admin, body, created_at FROM support_messages WHERE thread_id = ? ORDER BY id'
        ).bind(t.id).all()).results || [];
        await db.prepare(`UPDATE support_threads SET ${asAdmin ? 'admin_unread' : 'user_unread'} = 0 WHERE id = ?`).bind(t.id).run();
        const extra = await db.prepare(
          `SELECT (SELECT handle FROM users WHERE id = ?) AS handle,
                  (SELECT name FROM venues WHERE id = ?) AS venue_name`).bind(t.user_id || 0, t.venue_id || '').first();
        return json({
          ok: true,
          thread: {
            id: t.id, topic: t.topic, status: t.status, venue_id: t.venue_id, venue_name: extra?.venue_name || null,
            created_at: t.created_at, updated_at: t.updated_at,
            // who wrote in: only the admin view gets the email of a
            // signed-out sender (needed to answer them)
            ...(asAdmin ? { handle: extra?.handle || null, email: t.email || null } : {}),
          },
          messages: msgs.map(m => ({ id: m.id, from_admin: !!m.from_admin, body: m.body, at: m.created_at })),
        });
      }

      const all = admin && p.get('all') === '1';
      const rows = (await db.prepare(
        `SELECT t.id, t.topic, t.status, t.venue_id, t.updated_at, t.email,
                ${all ? 't.admin_unread' : 't.user_unread'} AS unread,
                u.handle, v.name AS venue_name,
                (SELECT body FROM support_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last,
                (SELECT from_admin FROM support_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_from_admin
           FROM support_threads t
           LEFT JOIN users u ON u.id = t.user_id
           LEFT JOIN venues v ON v.id = t.venue_id
          ${all ? '' : 'WHERE t.user_id = ?'}
          ORDER BY ${all ? "t.admin_unread DESC, t.status = 'closed', " : ''}t.updated_at DESC
          LIMIT ${all ? 150 : 50}`
      ).bind(...(all ? [] : [user.id])).all()).results || [];
      return json({
        ok: true,
        threads: rows.map(r => ({
          id: r.id, topic: r.topic, status: r.status, venue_id: r.venue_id, venue_name: r.venue_name || null,
          updated_at: r.updated_at, unread: !!r.unread,
          last: (r.last || '').slice(0, 140), last_from_admin: !!r.last_from_admin,
          ...(all ? { handle: r.handle || null, email: r.email || null } : {}),
        })),
      });
    }

    if (req.method !== 'POST') return json({ ok: false }, 405);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad request' }, 400);
    const now = new Date().toISOString();

    if (body.action === 'new') {
      const text = cleanBody(body.body);
      const topic = TOPICS.has(body.topic) ? body.topic : 'other';
      if (!text) return json({ ok: false, error: 'Write a message first.' }, 400);
      if (text.length > MAX_BODY) return json({ ok: false, error: `Keep it under ${MAX_BODY} characters.` }, 400);
      let email = null;
      if (!user) {
        email = typeof body.email === 'string' ? body.email.trim().slice(0, 254) : '';
        if (!EMAIL_RE.test(email)) return json({ ok: false, error: 'Add an email address so we can reply.' }, 400);
        const lim = await rateLimit(context, 'support-anon', 3, 3600);
        if (lim) return lim;
      } else {
        const lim = await rateLimit(context, 'support', 20, 3600);
        if (lim) return lim;
        const open = await db.prepare("SELECT COUNT(*) AS c FROM support_threads WHERE user_id = ? AND status = 'open'").bind(user.id).first();
        if ((open?.c || 0) >= MAX_OPEN_THREADS) return json({ ok: false, error: 'You have a lot of open conversations. Reply in one of those instead.' }, 429);
      }
      let venueId = typeof body.venue_id === 'string' ? body.venue_id.slice(0, 80) : null;
      if (venueId && !(await db.prepare('SELECT 1 FROM venues WHERE id = ?').bind(venueId).first())) venueId = null;
      const ins = await db.prepare(
        `INSERT INTO support_threads (user_id, email, topic, venue_id, status, created_at, updated_at, user_unread, admin_unread)
         VALUES (?, ?, ?, ?, 'open', ?, ?, 0, 1)`
      ).bind(user ? user.id : null, email, topic, venueId, now, now).run();
      const tid = ins.meta?.last_row_id;
      await db.prepare('INSERT INTO support_messages (thread_id, from_admin, body, created_at) VALUES (?, 0, ?, ?)').bind(tid, text, now).run();
      return json({ ok: true, thread_id: tid });
    }

    if (!user) return json({ ok: false, need_auth: true }, 401);
    const t = await threadFor(db, body.thread_id);
    if (!t) return json({ ok: false, error: 'not found' }, 404);

    if (body.action === 'reply') {
      const asAdmin = admin && body.as_admin === true;
      if (!asAdmin && t.user_id !== user.id) return json({ ok: false, error: 'not found' }, 404);
      const text = cleanBody(body.body);
      if (!text) return json({ ok: false, error: 'Write a message first.' }, 400);
      if (text.length > MAX_BODY) return json({ ok: false, error: `Keep it under ${MAX_BODY} characters.` }, 400);
      const lim = await rateLimit(context, 'support-reply', 60, 3600);
      if (lim) return lim;
      const n = await db.prepare('SELECT COUNT(*) AS c FROM support_messages WHERE thread_id = ?').bind(t.id).first();
      if ((n?.c || 0) >= MAX_MESSAGES) return json({ ok: false, error: 'This conversation is full. Start a new one.' }, 429);
      await db.batch([
        db.prepare('INSERT INTO support_messages (thread_id, from_admin, body, created_at) VALUES (?, ?, ?, ?)').bind(t.id, asAdmin ? 1 : 0, text, now),
        asAdmin
          ? db.prepare("UPDATE support_threads SET updated_at = ?, user_unread = CASE WHEN user_id IS NULL THEN 0 ELSE 1 END, admin_unread = 0 WHERE id = ?").bind(now, t.id)
          // the person writing back reopens a closed conversation
          : db.prepare("UPDATE support_threads SET updated_at = ?, admin_unread = 1, user_unread = 0, status = 'open' WHERE id = ?").bind(now, t.id),
      ]);
      return json({ ok: true });
    }

    if (body.action === 'close' || body.action === 'reopen') {
      if (!admin) return json({ ok: false, error: 'forbidden' }, 403);
      await db.prepare('UPDATE support_threads SET status = ?, admin_unread = 0 WHERE id = ?')
        .bind(body.action === 'close' ? 'closed' : 'open', t.id).run();
      return json({ ok: true });
    }
    return json({ ok: false, error: 'unknown action' }, 400);
  } catch (e) {
    console.error('[support]', e);
    return json({ ok: false, error: 'Something went wrong. Try again in a minute.' }, 500);
  }
}
