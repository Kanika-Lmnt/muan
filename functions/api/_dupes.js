import { resolveMapsCoords } from './pending.js';

// Duplicate check for new venue submissions (Dec 19 2026). An owner might
// send in a place that's already on Linshdee, live, listed, or waiting in
// someone else's submission. Used by GET /api/venue-check while the form is
// being filled in, and again by POST /api/venues before inserting, so the
// form can't be bypassed.
//
// Three signals, any one of which is enough to show the match:
//   name  — the names are the same once "café", "bar", "ຮ້ານ"… are taken
//           out, one contains the other, or they're within a typo or two
//   phone — the same last 8 digits
//   map   — the same Maps link, or the two points within 40 m
// The owner can still say "it's a different place" (two shops in one
// building is real); that choice is stored in venues.dup_hint for Kar.

// English filler goes as whole words only ("Baron" keeps its "bar"); Lao
// is written without spaces between words, so its filler goes wherever it
// appears
const STOP_EN = /\b(restaurant|coffee|cafe|bar|pub|the|vientiane|laos|and|co)\b/g;
const STOP_LO = ['ຮ້ານອາຫານ', 'ຮ້ານ', 'ຄາເຟ', 'ກາເຟ', 'ບາຣ໌', 'ວຽງຈັນ'];
export function normName(s) {
  let t = String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(STOP_EN, ' ');
  for (const w of STOP_LO) t = t.split(w.normalize('NFKD')).join(' ');
  return t.replace(/[^a-z0-9\u0E80-\u0EFF]+/g, '');
}
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
export function namesMatch(x, y) {
  const a = normName(x), b = normName(y);
  if (!a || !b) return false;
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  if (short >= 4 && (a.includes(b) || b.includes(a))) return true;
  return short >= 5 && 1 - lev(a, b) / Math.max(a.length, b.length) >= 0.82;
}
const digits = s => String(s || '').replace(/\D/g, '');
const metres = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const cleanUrl = u => String(u || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();

// q: { name, name_lo, phone, maps_url }. userId: the asker, so their own
// earlier submission reads as "you already sent this". Returns up to 3.
export async function findDuplicates(db, q, userId) {
  const rows = (await db.prepare(
    `SELECT v.id, v.name, v.short_name, v.name_lo, v.type, v.area, v.photos, v.contact, v.links,
            v.lat, v.lng, v.pin_status,
            (SELECT 1 FROM venue_owners o WHERE o.venue_id = v.id AND o.user_id = ?) AS mine
       FROM venues v
      WHERE v.pin_status IN ('placed', 'listed', 'pending') AND (v.status IS NULL OR v.status != 'closed')`
  ).bind(userId || 0).all()).results || [];
  const phone = digits(q.phone).slice(-8);
  const mapsUrl = cleanUrl(q.maps_url);
  const here = q.maps_url ? await resolveMapsCoords(String(q.maps_url).trim()).catch(() => null) : null;
  const out = [];
  for (const v of rows) {
    const reasons = [];
    const names = [v.name, v.short_name, v.name_lo].filter(Boolean);
    if ([q.name, q.name_lo].filter(Boolean).some(n => names.some(m => namesMatch(n, m)))) reasons.push('name');
    const vPhone = (() => { try { return digits(JSON.parse(v.contact || 'null')?.phone).slice(-8); } catch { return ''; } })();
    if (phone.length === 8 && vPhone === phone) reasons.push('phone');
    const vMaps = (() => { try { return JSON.parse(v.links || 'null')?.maps || ''; } catch { return ''; } })();
    if ((mapsUrl && vMaps && cleanUrl(vMaps) === mapsUrl) ||
        (here && v.lat != null && v.lng != null && metres(here, { lat: v.lat, lng: v.lng }) <= 40)) reasons.push('map');
    if (!reasons.length) continue;
    let photo = null;
    try { photo = JSON.parse(v.photos || '[]')[0] || null; } catch {}
    out.push({
      id: v.id, name: v.name, name_lo: v.name_lo || null, type: v.type, area: v.area || null,
      // someone else's submission still under review: name only
      photo: v.pin_status === 'pending' && !v.mine ? null : photo,
      status: v.pin_status === 'placed' ? 'live' : v.pin_status === 'listed' ? 'listed' : 'review',
      mine: !!v.mine, reasons,
    });
  }
  return out.sort((a, b) => b.reasons.length - a.reasons.length).slice(0, 3);
}
