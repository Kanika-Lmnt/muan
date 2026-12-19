import { getSessionUser } from './_auth.js';
import { rateLimit } from './_ratelimit.js';
import { findDuplicates } from './_dupes.js';

// GET /api/venue-check?name=&name_lo=&phone=&maps_url=
// The "already on Linshdee?" check the List your venue form runs as the
// owner types (see functions/api/_dupes.js for how a match is decided).
// Signed in only, like the form itself. Rate limited because a Maps short
// link costs one outbound fetch to resolve.
export async function onRequest(context) {
  if (context.request.method !== 'GET') return Response.json({ ok: false }, { status: 405 });
  try {
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });
    const limited = await rateLimit(context, 'venue-check', 30, 60);
    if (limited) return limited;
    const p = new URL(context.request.url).searchParams;
    const q = {};
    for (const k of ['name', 'name_lo', 'phone', 'maps_url']) q[k] = (p.get(k) || '').slice(0, 300);
    if (!q.name && !q.name_lo && !q.phone && !q.maps_url) return Response.json({ ok: true, matches: [] });
    return Response.json({ ok: true, matches: await findDuplicates(context.env.DB, q, user.id) },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[venue-check]', e);
    return Response.json({ ok: false, matches: [] }, { status: 500 });
  }
}
