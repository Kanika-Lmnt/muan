// /go/<source> — the short links in ads and bios (Dec 19 2026). Counts one
// click for that source today (Vientiane time) and sends the visitor to the
// app. Only known sources count, so nobody can fill the table with junk
// names; anything else still redirects, uncounted. No cookie, no IP, no
// user id: a number per source per day (migrations/027_link_clicks.sql).
// Short forms (linshdee.com/tt, /fb, /ig) are in _redirects.
const SOURCES = new Set(['tiktok', 'facebook', 'instagram', 'youtube', 'qr', 'line', 'whatsapp']);

export async function onRequestGet(context) {
  const src = String(context.params.src || '').toLowerCase();
  const dest = new URL('/', context.request.url);
  if (SOURCES.has(src)) {
    dest.searchParams.set('ref', src);
    const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    // never let counting delay or break the redirect
    context.waitUntil(context.env.DB.prepare(
      'INSERT INTO link_clicks (src, day, n) VALUES (?, ?, 1) ON CONFLICT(src, day) DO UPDATE SET n = n + 1'
    ).bind(src, day).run().catch(e => console.error('[go]', e)));
  }
  return Response.redirect(dest.toString(), 302);
}
