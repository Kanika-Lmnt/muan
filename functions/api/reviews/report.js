// POST /api/reviews/report { id } — "this review shouldn't be here".
// One report per person per review. Once HIDE_AFTER_REPORTS different
// people have reported it, it's hidden from everyone but its author and
// Kar, who can put it back (moderate.js).
import { getSessionUser } from '../_auth.js';
import { rateLimit } from '../_ratelimit.js';
import { HIDE_AFTER_REPORTS, refreshVenueRating } from '../_reviews.js';

export async function onRequestPost(context) {
  try {
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });
    const limited = await rateLimit(context, 'review-report', 10, 60);
    if (limited) return limited;
    const id = Number((await context.request.json().catch(() => null))?.id);
    if (!Number.isInteger(id)) return Response.json({ ok: false, error: 'id required' }, { status: 400 });
    const db = context.env.DB;
    const r = await db.prepare('SELECT id, user_id, venue_id, hidden FROM reviews WHERE id = ?').bind(id).first();
    if (!r) return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    if (r.user_id === user.id) return Response.json({ ok: false, error: "that's your own review" }, { status: 400 });
    await db.prepare('INSERT OR IGNORE INTO review_reports (review_id, reporter_id, created_at) VALUES (?, ?, ?)')
      .bind(id, user.id, new Date().toISOString()).run();
    const n = (await db.prepare('SELECT COUNT(*) AS n FROM review_reports WHERE review_id = ?').bind(id).first())?.n || 0;
    if (n >= HIDE_AFTER_REPORTS && !r.hidden) {
      await db.prepare('UPDATE reviews SET hidden = 1 WHERE id = ?').bind(id).run();
      await refreshVenueRating(context, r.venue_id);
    }
    return Response.json({ ok: true });
  } catch (e) {
    console.error('[reviews/report]', e);
    return Response.json({ ok: false, error: 'could not report' }, { status: 500 });
  }
}
