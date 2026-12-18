// POST /api/vibe { venue_id, crowd, live_music }
//
// "How is it right now?" — asked straight after a check-in, and answerable
// from the venue page for as long as that check-in is under 3 hours old.
// Stored against the check-in itself (migrations/020_vibe_regulars.sql), so
// the only people who can describe a place are people the server's
// location check put there. Answering again updates the same row: the
// place got busier, the band started. Shown to everyone without names, for
// 2 hours (functions/api/vibes-now.js).
import { getSessionUser } from './_auth.js';

const CROWDS = new Set(['quiet', 'lively', 'packed']);
const VIBE_WINDOW_MS = 3 * 60 * 60 * 1000;

export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  try {
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });
    const body = await context.request.json().catch(() => null);
    const venueId = body?.venue_id, crowd = body?.crowd;
    if (typeof venueId !== 'string' || !CROWDS.has(crowd)) {
      return Response.json({ ok: false, error: 'venue_id and a crowd of quiet, lively or packed' }, { status: 400 });
    }
    const live = body?.live_music === true ? 1 : 0;
    const since = new Date(Date.now() - VIBE_WINDOW_MS).toISOString();
    const ci = await context.env.DB.prepare(
      'SELECT id FROM checkins WHERE user_id = ? AND venue_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1'
    ).bind(user.id, venueId, since).first();
    if (!ci) return Response.json({ ok: false, error: 'check in there first', not_here: true }, { status: 403 });
    await context.env.DB.prepare(
      `INSERT INTO vibe_reports (checkin_id, user_id, venue_id, crowd, live_music, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (checkin_id) DO UPDATE SET crowd = excluded.crowd, live_music = excluded.live_music, created_at = excluded.created_at`
    ).bind(ci.id, user.id, venueId, crowd, live, new Date().toISOString()).run();
    return Response.json({ ok: true });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, error: 'could not save' }, { status: 500 });
  }
}
