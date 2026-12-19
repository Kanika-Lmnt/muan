// /api/reviews — stars and comments on a place (migrations/021_reviews.sql).
//
//   GET    /api/reviews?venue=<id>       anyone; the list, the average and
//                                         the signed-in person's own review
//   POST   /api/reviews { venue_id, stars, body }   create or edit your own
//   DELETE /api/reviews?venue=<id>       delete your own
//
// Open to every signed-in person on every placed venue — no check-in
// needed. Whether the reviewer has checked in there is shown next to the
// review instead, so readers can weigh it. Owners can't review their own
// place.
import { getSessionUser } from './_auth.js';
import { isAdmin } from './_admin.js';
import { rateLimit } from './_ratelimit.js';
import { MAX_BODY, refreshVenueRating, cleanBody } from './_reviews.js';

const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function onRequest(context) {
  const m = context.request.method;
  try {
    if (m === 'GET') return await list(context);
    if (m === 'POST') return await save(context);
    if (m === 'DELETE') return await remove(context);
    return json({ ok: false, error: 'method not allowed' }, 405);
  } catch (e) {
    console.error('[reviews]', e);
    return json({ ok: false, error: 'something went wrong' }, 500);
  }
}

async function list(context) {
  const venueId = new URL(context.request.url).searchParams.get('venue');
  if (!venueId) return json({ ok: false, error: 'venue required' }, 400);
  const db = context.env.DB;
  const user = await getSessionUser(context);
  const admin = isAdmin(context, user);
  const uid = user ? user.id : -1;

  const rows = (await db.prepare(
    `SELECT r.id, r.stars, r.body, r.created_at, r.updated_at, r.hidden,
            r.user_id = ?1 AS own, u.handle, u.avatar_url,
            EXISTS (SELECT 1 FROM checkins c WHERE c.user_id = r.user_id AND c.venue_id = r.venue_id) AS visited,
            EXISTS (SELECT 1 FROM review_reports p WHERE p.review_id = r.id AND p.reporter_id = ?1) AS reported
       FROM reviews r JOIN users u ON u.id = r.user_id
      WHERE r.venue_id = ?2 AND (r.hidden = 0 OR r.user_id = ?1 OR ?3 = 1)
      ORDER BY r.updated_at DESC LIMIT 200`
  ).bind(uid, venueId, admin ? 1 : 0).all()).results || [];

  const visible = rows.filter(r => !r.hidden);
  const dist = [0, 0, 0, 0, 0];
  visible.forEach(r => { dist[r.stars - 1]++; });
  const count = visible.length;
  const avg = count ? Math.round(visible.reduce((s, r) => s + r.stars, 0) / count * 100) / 100 : null;

  let canReview = false, why = user ? null : 'sign_in';
  if (user) {
    const owner = await db.prepare('SELECT 1 FROM venue_owners WHERE user_id = ? AND venue_id = ?')
      .bind(user.id, venueId).first();
    if (owner) why = 'owner'; else canReview = true;
  }

  return json({
    ok: true, count, avg, dist, is_admin: admin, can_review: canReview, why_not: why,
    handle: user ? user.handle : null,
    reviews: rows.map(r => ({
      id: r.id, stars: r.stars, body: r.body || '', created_at: r.created_at, updated_at: r.updated_at,
      hidden: !!r.hidden, own: !!r.own, handle: r.handle, avatar_url: r.avatar_url || null,
      visited: !!r.visited, reported: !!r.reported,
    })),
  });
}

async function save(context) {
  const user = await getSessionUser(context);
  if (!user) return json({ ok: false, need_auth: true }, 401);
  const limited = await rateLimit(context, 'reviews', 20, 60);
  if (limited) return limited;
  const body = await context.request.json().catch(() => null);
  const venueId = body?.venue_id;
  const stars = Number(body?.stars);
  const text = cleanBody(body?.body);
  if (typeof venueId !== 'string' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    return json({ ok: false, error: 'a venue and 1 to 5 stars' }, 400);
  }
  if (text.length > MAX_BODY) return json({ ok: false, error: `keep it under ${MAX_BODY} characters` }, 400);
  const db = context.env.DB;
  const venue = await db.prepare('SELECT id, pin_status FROM venues WHERE id = ?').bind(venueId).first();
  // listed venues (no pin yet) take no reviews either, like the venue page
  if (!venue || venue.pin_status === 'pending' || venue.pin_status === 'listed') return json({ ok: false, error: 'no such place' }, 404);
  const owner = await db.prepare('SELECT 1 FROM venue_owners WHERE user_id = ? AND venue_id = ?')
    .bind(user.id, venueId).first();
  if (owner) return json({ ok: false, error: "you can't review your own place" }, 403);

  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO reviews (user_id, venue_id, stars, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, venue_id) DO UPDATE SET stars = excluded.stars, body = excluded.body, updated_at = excluded.updated_at`
  ).bind(user.id, venueId, stars, text || null, now, now).run();
  const agg = await refreshVenueRating(context, venueId);
  return json({ ok: true, ...agg });
}

async function remove(context) {
  const user = await getSessionUser(context);
  if (!user) return json({ ok: false, need_auth: true }, 401);
  const venueId = new URL(context.request.url).searchParams.get('venue');
  if (!venueId) return json({ ok: false, error: 'venue required' }, 400);
  const db = context.env.DB;
  const r = await db.prepare('SELECT id FROM reviews WHERE user_id = ? AND venue_id = ?').bind(user.id, venueId).first();
  if (r) {
    await db.batch([
      db.prepare('DELETE FROM review_reports WHERE review_id = ?').bind(r.id),
      db.prepare('DELETE FROM reviews WHERE id = ?').bind(r.id),
    ]);
  }
  const agg = await refreshVenueRating(context, venueId);
  return json({ ok: true, ...agg });
}
