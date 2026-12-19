import { rateLimit } from './_ratelimit.js';

// POST /api/tap { venue_id, kind } — "someone is heading here": counts a
// Directions / Call / Google Maps tap for a venue (migrations/023). Anonymous
// on purpose: no session is read and nothing about the person is stored,
// only +1 on today's count. The client also sends each venue+kind at most
// once per device per day, and the rate limit caps a single address, so
// one person can't push a place up Recommended. Read back only as a 30-day
// total in /api/venues (taps_30d, from 3 up).
const KINDS = new Set(['directions', 'call', 'maps']);

export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  const limited = await rateLimit(context, 'tap', 20, 60);
  if (limited) return limited;
  try {
    const body = await context.request.json().catch(() => null);
    const venueId = body && typeof body.venue_id === 'string' ? body.venue_id.slice(0, 80) : '';
    const kind = body && KINDS.has(body.kind) ? body.kind : '';
    if (!venueId || !kind) return Response.json({ ok: false, error: 'bad request' }, { status: 400 });
    const db = context.env.DB;
    const v = await db.prepare("SELECT 1 FROM venues WHERE id = ? AND pin_status IN ('placed', 'listed')").bind(venueId).first();
    if (!v) return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    // Vientiane date (UTC+7), so "today" turns over at local midnight
    const day = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    await db.prepare(
      `INSERT INTO venue_taps (venue_id, day, kind, n) VALUES (?, ?, ?, 1)
       ON CONFLICT (venue_id, day, kind) DO UPDATE SET n = n + 1`
    ).bind(venueId, day, kind).run();
    return Response.json({ ok: true });
  } catch (e) {
    console.error('[tap]', e);
    return Response.json({ ok: false }, { status: 500 });
  }
}
