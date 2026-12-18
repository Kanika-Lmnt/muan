import { getSessionUser } from '../_auth.js';

// POST /api/me/regular-visibility { show: true | false }
//
// Whether this person's name appears in the "Regulars" list on the page of
// a place they're a regular at (5+ check-ins there in 180 days — see
// functions/api/venue-stats.js). Off until they say yes: asked once, the
// first time they become a regular anywhere, and changeable on You.
// Being a regular is never shown under their name without this.
export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }
  try {
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });
    const body = await context.request.json().catch(() => null);
    if (typeof body?.show !== 'boolean') {
      return Response.json({ ok: false, error: 'show must be true or false' }, { status: 400 });
    }
    await context.env.DB.prepare('UPDATE users SET show_regular = ? WHERE id = ?')
      .bind(body.show ? 1 : 0, user.id).run();
    return Response.json({ ok: true, show_regular: body.show });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, error: 'could not save' }, { status: 500 });
  }
}
