import { getSessionUser } from './_auth.js';
import { rateLimit } from './_ratelimit.js';

// Friends (Dec 19 2026, migrations/024_friends.sql).
//
// GET  /api/friends  -> { me: { handle, code, share }, friends: [...], incoming: [...], outgoing: [...] }
// POST /api/friends  { action, handle?, code?, on? }
//   request  { handle } -> asks @handle; pending until they accept
//   request  { code }   -> from an invite link: the link's owner shared it,
//                          so this makes you friends straight away
//   accept / decline / cancel / remove  { handle }
//   share    { on }     -> show my recent check-ins to my friends or not
//
// What a friend sees about you: your @handle and photo, and — only while
// your share setting is on — the place of your latest check-in if it was in
// the last RECENT_HOURS, with how long ago. Never a position, never older
// history. Pairs are stored with a < b (schema.sql).
const RECENT_HOURS = 6;
const MAX_FRIENDS = 300;
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

const pair = (x, y) => (x < y ? [x, y] : [y, x]);
const json = (b, s = 200) => Response.json(b, { status: s });

async function ensureCode(db, user) {
  const row = await db.prepare('SELECT friend_code FROM users WHERE id = ?').bind(user.id).first();
  if (row?.friend_code) return row.friend_code;
  for (let i = 0; i < 5; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const code = [...bytes].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
    try {
      await db.prepare('UPDATE users SET friend_code = ? WHERE id = ? AND friend_code IS NULL').bind(code, user.id).run();
      const again = await db.prepare('SELECT friend_code FROM users WHERE id = ?').bind(user.id).first();
      if (again?.friend_code) return again.friend_code;
    } catch (e) { /* unique clash: try another */ }
  }
  return null;
}

async function list(db, user) {
  const me = await db.prepare('SELECT handle, share_with_friends FROM users WHERE id = ?').bind(user.id).first();
  const code = await ensureCode(db, user);
  const rows = (await db.prepare(
    `SELECT f.status, f.requested_by, u.id, u.handle, u.avatar_url, u.share_with_friends
       FROM friendships f JOIN users u ON u.id = CASE WHEN f.a = ?1 THEN f.b ELSE f.a END
      WHERE f.a = ?1 OR f.b = ?1`
  ).bind(user.id).all()).results || [];
  const since = new Date(Date.now() - RECENT_HOURS * 3600e3).toISOString();
  // one query for every sharing friend's latest recent check-in
  const sharingIds = rows.filter(r => r.status === 'accepted' && r.share_with_friends).map(r => r.id);
  const lastBy = new Map();
  if (sharingIds.length) {
    const recent = (await db.prepare(
      `SELECT c.user_id, c.venue_id, c.created_at, v.name, v.short_name
         FROM checkins c
         JOIN (SELECT user_id, MAX(created_at) AS m FROM checkins
                WHERE created_at > ?1 AND user_id IN (SELECT value FROM json_each(?2)) GROUP BY user_id) t
           ON t.user_id = c.user_id AND t.m = c.created_at
         LEFT JOIN venues v ON v.id = c.venue_id`
    ).bind(since, JSON.stringify(sharingIds)).all()).results || [];
    for (const c of recent) lastBy.set(c.user_id, { venue_id: c.venue_id, venue: c.short_name || c.name || c.venue_id, at: c.created_at });
  }
  const friends = [], incoming = [], outgoing = [];
  for (const r of rows) {
    const who = { handle: r.handle, avatar_url: r.avatar_url || null };
    if (r.status === 'accepted') {
      friends.push({ ...who, sharing: !!r.share_with_friends, last: lastBy.get(r.id) || null });
    } else if (r.requested_by === user.id) outgoing.push(who);
    else incoming.push(who);
  }
  // out now first (most recent check-in), then by name
  friends.sort((x, y) => (y.last?.at || '').localeCompare(x.last?.at || '') || x.handle.localeCompare(y.handle));
  return { ok: true, me: { handle: me?.handle, code, share: !!me?.share_with_friends }, friends, incoming, outgoing };
}

async function friendCount(db, id) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM friendships WHERE (a = ?1 OR b = ?1) AND status = 'accepted'").bind(id).first())?.n || 0;
}

export async function onRequest(context) {
  const db = context.env.DB;
  try {
    const user = await getSessionUser(context);
    if (!user) return json({ ok: false, need_auth: true }, 401);
    if (context.request.method === 'GET') return json(await list(db, user));
    if (context.request.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);

    const limited = await rateLimit(context, 'friends', 30, 60);
    if (limited) return limited;
    const body = await context.request.json().catch(() => null) || {};
    const action = body.action;

    if (action === 'share') {
      if (typeof body.on !== 'boolean') return json({ ok: false, error: 'on must be true or false' }, 400);
      await db.prepare('UPDATE users SET share_with_friends = ? WHERE id = ?').bind(body.on ? 1 : 0, user.id).run();
      return json(await list(db, user));
    }

    // whoever the action is about
    let other = null;
    if (typeof body.code === 'string' && body.code) {
      other = await db.prepare('SELECT id, handle FROM users WHERE friend_code = ?').bind(body.code.toLowerCase().slice(0, 16)).first();
    } else if (typeof body.handle === 'string' && body.handle) {
      const h = body.handle.trim().replace(/^@/, '').toLowerCase().slice(0, 40);
      other = await db.prepare('SELECT id, handle FROM users WHERE lower(handle) = ?').bind(h).first();
    }
    if (!other) return json({ ok: false, error: 'not_found' }, 404);
    if (other.id === user.id) return json({ ok: false, error: 'self' }, 400);
    const [a, b] = pair(user.id, other.id);
    const row = await db.prepare('SELECT status, requested_by FROM friendships WHERE a = ? AND b = ?').bind(a, b).first();
    const now = new Date().toISOString();

    if (action === 'request') {
      if (row?.status === 'accepted') return json({ ...(await list(db, user)), already: true });
      const viaLink = !!body.code;
      // they already asked me, or I'm using their own invite link: friends now
      if (viaLink || (row && row.requested_by === other.id)) {
        if (await friendCount(db, user.id) >= MAX_FRIENDS) return json({ ok: false, error: 'too_many' }, 400);
        await db.prepare(
          `INSERT INTO friendships (a, b, status, requested_by, created_at) VALUES (?, ?, 'accepted', ?, ?)
           ON CONFLICT (a, b) DO UPDATE SET status = 'accepted'`
        ).bind(a, b, other.id, now).run();
        return json({ ...(await list(db, user)), added: other.handle });
      }
      if (!row) {
        await db.prepare(`INSERT INTO friendships (a, b, status, requested_by, created_at) VALUES (?, ?, 'pending', ?, ?)`)
          .bind(a, b, user.id, now).run();
      }
      return json({ ...(await list(db, user)), requested: other.handle });
    }
    if (action === 'accept') {
      if (!row || row.status !== 'pending' || row.requested_by !== other.id) return json({ ok: false, error: 'no_request' }, 400);
      if (await friendCount(db, user.id) >= MAX_FRIENDS) return json({ ok: false, error: 'too_many' }, 400);
      await db.prepare("UPDATE friendships SET status = 'accepted' WHERE a = ? AND b = ?").bind(a, b).run();
      return json({ ...(await list(db, user)), added: other.handle });
    }
    if (action === 'decline' || action === 'cancel' || action === 'remove') {
      await db.prepare('DELETE FROM friendships WHERE a = ? AND b = ?').bind(a, b).run();
      return json(await list(db, user));
    }
    return json({ ok: false, error: 'bad action' }, 400);
  } catch (e) {
    console.error('[friends]', e);
    return json({ ok: false, error: 'something went wrong' }, 500);
  }
}
