import { getSessionUser } from './_auth.js';
import { isAdmin } from './_admin.js';

// GET /api/clicks — admin only: clicks on the /go/<source> links, per
// source, for the last 7 and 30 days (migrations/027_link_clicks.sql).
export async function onRequestGet(context) {
  try {
    const user = await getSessionUser(context);
    if (!isAdmin(context, user)) return Response.json({ ok: false }, { status: 403 });
    const today = new Date(Date.now() + 7 * 3600e3);
    const ago = (d) => new Date(today.getTime() - d * 864e5).toISOString().slice(0, 10);
    const rows = (await context.env.DB.prepare(
      `SELECT src, SUM(CASE WHEN day >= ? THEN n ELSE 0 END) AS d7, SUM(n) AS d30
         FROM link_clicks WHERE day >= ? GROUP BY src ORDER BY d30 DESC`
    ).bind(ago(6), ago(29)).all()).results || [];
    return Response.json({ ok: true, sources: rows }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[clicks]', e);
    return Response.json({ ok: false }, { status: 500 });
  }
}
