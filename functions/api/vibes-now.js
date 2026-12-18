// GET /api/vibes-now
//
// What people who checked in said about each place in the last 2 hours
// (POST /api/vibe): how busy it is, and whether there's live music. No
// names, no counts — one answer per place, and how fresh it is in three
// buckets rather than a minute, so a single report says "someone was here
// recently", never "X arrived at 21:14".
//
// Real reports only. A place nobody has described lately is simply absent:
// the app shows nothing for it rather than a guess (CLAUDE.md, data
// integrity — never fabricate "X people here").
const WINDOW_MIN = 120;
const LIVE_MIN = 90;      // "live music" goes stale faster than a crowd does
const RECENT_MIN = 45;    // reports newer than this count double

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/vibes-now', request.url).toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const now = Date.now();
    const since = new Date(now - WINDOW_MIN * 60000).toISOString();
    const rows = await env.DB.prepare(
      'SELECT venue_id, crowd, live_music, created_at FROM vibe_reports WHERE created_at > ? ORDER BY created_at DESC'
    ).bind(since).all();

    const per = {};
    for (const r of rows.results) {
      const mins = (now - new Date(r.created_at).getTime()) / 60000;
      const p = per[r.venue_id] || (per[r.venue_id] = { score: {}, newest: mins, newestCrowd: r.crowd, live: false });
      p.score[r.crowd] = (p.score[r.crowd] || 0) + (mins < RECENT_MIN ? 1 : 0.5);
      if (r.live_music && mins < LIVE_MIN) p.live = true;
    }
    const vibes = {};
    for (const [id, p] of Object.entries(per)) {
      const top = Math.max(...Object.values(p.score));
      const leaders = Object.keys(p.score).filter(c => p.score[c] === top);
      // a tie goes to whatever the newest report said
      const crowd = leaders.includes(p.newestCrowd) ? p.newestCrowd : leaders[0];
      vibes[id] = {
        crowd,
        live: p.live,
        when: p.newest < 20 ? 'now' : p.newest < 60 ? 'hour' : 'earlier',
      };
    }
    const res = Response.json({ ok: true, vibes }, {
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=60' },
    });
    context.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  } catch (e) {
    // e.g. migration 020 not applied yet: no vibes is a fine answer
    console.error(e);
    return Response.json({ ok: true, vibes: {} });
  }
}
