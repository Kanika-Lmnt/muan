// POST /api/reviews/moderate { id, hidden } — admin only (ADMIN_USER_IDS).
// Hides a review, or puts back one that reports hid. Putting one back
// clears its reports, so the same three people can't re-hide it at once.
import { getSessionUser } from '../_auth.js';
import { isAdmin } from '../_admin.js';
import { refreshVenueRating } from '../_reviews.js';

export async function onRequestPost(context) {
  try {
    const user = await getSessionUser(context);
    if (!isAdmin(context, user)) return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
    const body = await context.request.json().catch(() => null);
    const id = Number(body?.id), hidden = body?.hidden ? 1 : 0;
    if (!Number.isInteger(id)) return Response.json({ ok: false, error: 'id required' }, { status: 400 });
    const db = context.env.DB;
    const r = await db.prepare('SELECT venue_id FROM reviews WHERE id = ?').bind(id).first();
    if (!r) return Response.json({ ok: false, error: 'not found' }, { status: 404 });
    const stmts = [db.prepare('UPDATE reviews SET hidden = ? WHERE id = ?').bind(hidden, id)];
    if (!hidden) stmts.push(db.prepare('DELETE FROM review_reports WHERE review_id = ?').bind(id));
    await db.batch(stmts);
    const agg = await refreshVenueRating(context, r.venue_id);
    return Response.json({ ok: true, ...agg });
  } catch (e) {
    console.error('[reviews/moderate]', e);
    return Response.json({ ok: false, error: 'could not update' }, { status: 500 });
  }
}
