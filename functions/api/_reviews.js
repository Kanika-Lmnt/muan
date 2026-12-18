// Shared by the review endpoints and account deletion.

export const MAX_BODY = 500;
export const HIDE_AFTER_REPORTS = 3;

// The venue's rating and review_count, recomputed from the reviews people
// can actually see. AVG over no rows is NULL, so a venue whose last review
// goes away goes back to showing no rating line at all.
export async function refreshVenueRating(context, venueId) {
  const db = context.env.DB;
  const row = await db.prepare(
    `SELECT ROUND(AVG(stars), 2) AS avg, COUNT(*) AS n FROM reviews WHERE venue_id = ? AND hidden = 0`
  ).bind(venueId).first();
  const n = row?.n || 0;
  await db.prepare('UPDATE venues SET rating = ?, review_count = ? WHERE id = ?')
    .bind(n ? row.avg : null, n, venueId).run();
  // the public list is cached at the edge for an hour; drop it so the new
  // number shows on the cards now rather than then
  try {
    const url = new URL('/api/venues', context.request.url).toString();
    await caches.default.delete(new Request(url, { method: 'GET' }));
  } catch (e) { /* the hour-long TTL catches up on its own */ }
  return { rating: n ? row.avg : null, review_count: n };
}

// Plain text only: no control characters but newlines, no more than one
// blank line in a row, trimmed. Escaping for HTML happens in the client.
export function cleanBody(s) {
  if (typeof s !== 'string') return '';
  return s.replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
