import { getSessionUser } from './_auth.js';
import { isAdmin } from './_admin.js';

// POST /api/venues-refresh — Kar's "Refresh venue list now" button on the
// You tab (js/app.js, admin only). /api/venues keeps its response in the
// edge cache for up to an hour (functions/api/venues.js, s-maxage=3600).
// The app's own write paths purge it (owner edits, approve/reject, new
// submissions), but an edit made straight in the D1 console does not, so
// it could take up to an hour to reach anyone. This drops that cached copy
// so the next visit reads D1 again.
//
// caches.default is per Cloudflare data centre: this clears the copy in
// the one serving Kar's request. Visitors in Vientiane are served by the
// same nearby data centre, so in practice they see it at once; anyone
// routed elsewhere still gets it within the hour, as before.
//
// Admin-gated by user id like approve.js — 403 for anyone else. Purging is
// harmless (the next request just reads D1), but it is still not public.
export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  try {
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });
    if (!isAdmin(context, user)) {
      return Response.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }
    const publicVenuesUrl = new URL('/api/venues', context.request.url).toString();
    const purged = await caches.default.delete(new Request(publicVenuesUrl, { method: 'GET' }));
    return Response.json({ ok: true, purged });
  } catch (e) {
    console.error('venues-refresh failed', e);
    return Response.json({ ok: false, error: 'server error' }, { status: 500 });
  }
}
