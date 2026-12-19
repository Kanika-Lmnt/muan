import { getSessionUser } from './_auth.js';
import { rateLimit } from './_ratelimit.js';

// GET  /api/board            -> this month's board: who went out most
// POST /api/board { on }     -> join or leave it (signed in)
//
// Opt-in (migrations/025): only people with on_board = 1 are listed.
// Ranked by nights out this month (distinct Vientiane dates with a
// check-in), then different places, then embers. Each row carries the
// title the app gave them: their flame stage (from embers and the
// phai_thresholds config, same as /api/me) — the client adds the level.
const STAGES = ['ember', 'flicker', 'flame', 'blaze', 'naga'];
const LIMIT = 50;

function monthStartUtc() {
  const now = new Date(Date.now() + 7 * 3600e3);            // Vientiane wall clock
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 7 * 3600e3;
  return new Date(start).toISOString();
}

async function board(db, user) {
  const cfg = await db.prepare("SELECT value FROM config WHERE key = 'phai_thresholds'").first();
  const t = JSON.parse(cfg?.value || '[0,100,400,1200,3000]');
  const stageOf = (e) => { let s = 'ember'; t.forEach((x, i) => { if (e >= x) s = STAGES[i]; }); return s; };
  const since = monthStartUtc();
  const rows = (await db.prepare(
    `SELECT u.id, u.handle, u.avatar_url, u.embers_total,
            COUNT(DISTINCT date(c.created_at, '+7 hours')) AS nights,
            COUNT(DISTINCT c.venue_id) AS places
       FROM checkins c JOIN users u ON u.id = c.user_id
      WHERE c.created_at >= ? AND u.on_board = 1 AND u.ghost = 0
      GROUP BY u.id
      ORDER BY nights DESC, places DESC, u.embers_total DESC
      LIMIT ${LIMIT}`
  ).bind(since).all()).results || [];
  let rank = 0, prev = null;
  const list = rows.map((r, i) => {
    const key = `${r.nights}|${r.places}`;
    if (key !== prev) { rank = i + 1; prev = key; }
    return { rank, handle: r.handle, avatar_url: r.avatar_url || null, nights: r.nights, places: r.places,
      embers: r.embers_total, stage: stageOf(r.embers_total), me: !!user && r.id === user.id };
  });
  let me = null;
  if (user) {
    const u = await db.prepare('SELECT on_board FROM users WHERE id = ?').bind(user.id).first();
    me = { on: !!u?.on_board };
  }
  return { ok: true, month: since, board: list, me };
}

export async function onRequest(context) {
  const db = context.env.DB;
  try {
    const user = await getSessionUser(context);
    if (context.request.method === 'GET') return Response.json(await board(db, user));
    if (context.request.method !== 'POST') return Response.json({ ok: false }, { status: 405 });
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });
    const limited = await rateLimit(context, 'board', 20, 60);
    if (limited) return limited;
    const body = await context.request.json().catch(() => null);
    if (typeof body?.on !== 'boolean') return Response.json({ ok: false, error: 'on must be true or false' }, { status: 400 });
    await db.prepare('UPDATE users SET on_board = ? WHERE id = ?').bind(body.on ? 1 : 0, user.id).run();
    return Response.json(await board(db, user));
  } catch (e) {
    console.error('[board]', e);
    return Response.json({ ok: false }, { status: 500 });
  }
}
