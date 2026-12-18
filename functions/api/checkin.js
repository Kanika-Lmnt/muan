import { getSessionUser } from './_auth.js';
import { computeHeat } from './_heat.js';
import { checkinRadiusFrom } from './_checkin-config.js';
import { vtMonth, prevMonthOf, vtMonthRange, vtNight } from './_time.js';
import { RIVERSIDE_VENUES } from './_riverside.js';
import { challengeFor, monthRows, challengeProgress, CHALLENGE_EMBERS } from './_challenges.js';
import { REGULAR_VISITS, regularSince } from './_regulars.js';

const PHAI_STAGES = ['ember', 'flicker', 'flame', 'blaze', 'naga'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/* DEAD CODE — kept commented out as a documented revert path only.
   As of the venues-table migration (migrations/005_venues.sql), lat/lng/
   name/hours are read live from D1's `venues` table (see the query in
   onRequest() below) instead of these hardcoded objects. Verified via a
   data-diff against D1 immediately before the switch: all 28 ids, every
   lat/lng, and every hours object matched exactly, so nothing here was
   silently stale at cutover time. If check-ins start failing for venues
   that render fine on the map, that's the D1 read to suspect first — these
   objects are left here so reverting is a one-line change back to them
   instead of reconstructing this data under pressure. Delete for real once
   the D1 path has run clean in production for a while.

const VENUE_COORDS = {
  "kong-view": { lat: 17.9678909, lng: 102.5805278, name: "Kong View" },
  "chokdee-cafe": { lat: 17.9630719, lng: 102.6058379, name: "Chokdee Café Belgian Beer Bar" },
  "sinouk-khemkhong": { lat: 17.9636131, lng: 102.6039109, name: "Café Sinouk Khemkhong" },
  "itecc-hall": { lat: 17.9607924, lng: 102.6439024, name: "ITECC" },
  "go-dunk": { lat: 17.9690462, lng: 102.6103675, name: "Go Dunk" },
  "status-bar": { lat: 17.969079, lng: 102.609883, name: "Status" },
  "rustic-white": { lat: 17.9582834, lng: 102.6107121, name: "Rustic" },
  "baron": { lat: 17.9632547, lng: 102.6054528, name: "Baron" },
  "mahasan": { lat: 17.9631989, lng: 102.6054431, name: "Mahasan" },
  "treekoff-watchane": { lat: 17.9663429, lng: 102.6018097, name: "Treekoff" },
  "tree-town": { lat: 17.9650688, lng: 102.6021906, name: "Tree Town" },
  "common-grounds": { lat: 17.964785, lng: 102.6026191, name: "Common Grounds" },
  "drip-1920s": { lat: 17.9695095, lng: 102.6052324, name: "Drip 1920s" },
  "maomao-matcha": { lat: 17.9737332, lng: 102.6338178, name: "MaoMao" },
  "vte-night-market": { lat: 17.9628193, lng: 102.6061735, name: "Vientiane Night Market" },
  "night-street": { lat: 17.9604, lng: 102.6085, name: "Night Street" },
  "farsai-cafe": { lat: 18.0083709, lng: 102.6436896, name: "Farsai Cafe & Restaurant" },
  "corebeer": { lat: 17.9491828, lng: 102.6190028, name: "Corebeer Brewery" },
  "parkson-laos": { lat: 17.9613647, lng: 102.61853, name: "Parkson (Naga Mall)" },
  "kokkok-mega-mall": { lat: 17.9760734, lng: 102.6247692, name: "KOKKOK Mega Mall Patuxay" },
  "madame-cocktail": { lat: 17.9663052, lng: 102.6056738, name: "MADAME Cocktail Bar" },
  "tipsy-elephant": { lat: 17.9650263, lng: 102.6027337, name: "Tipsy Elephant Rooftop Lounge" },
  "stellar-bar": { lat: 17.9650516, lng: 102.6001079, name: "Stellar Bar" },
  "blues-box": { lat: 17.9647287, lng: 102.6084091, name: "The Blues Box" },
  "wind-west": { lat: 17.9674176, lng: 102.6010777, name: "Wind West" },
  "seventh-heaven": { lat: 17.9657665, lng: 102.5967715, name: "7th Heaven" },
  "sathiti-cafe": { lat: 17.9685234, lng: 102.6049603, name: "Sathiti Café" },
  "anthophile": { lat: 17.9814029, lng: 102.6799532, name: "Anthophile" }
};

// hours duplicated from venues.json — keep in sync when adding venues
const VENUE_HOURS = {
  "kong-view": {
    mon: "16:30-23:30", tue: "16:30-23:30", wed: "16:30-23:30",
    thu: "16:30-23:30", fri: "16:30-23:30", sat: "16:30-23:30", sun: "16:30-23:30"
  },
  "chokdee-cafe": {
    mon: "10:00-23:30", tue: "10:00-23:30", wed: "10:00-23:30",
    thu: "10:00-23:30", fri: "10:00-23:30", sat: "10:00-23:30", sun: "10:00-23:30"
  },
  "sinouk-khemkhong": {
    mon: "07:00-22:00", tue: "07:00-22:00", wed: "07:00-22:00",
    thu: "07:00-22:00", fri: "07:00-22:00", sat: "07:00-22:00", sun: "07:00-22:00"
  },
  "itecc-hall": null,
  "go-dunk": null,
  "status-bar": null,
  "rustic-white": {
    mon: "19:00-24:00", tue: "19:00-24:00", wed: "19:00-24:00",
    thu: "19:00-24:00", fri: "19:00-24:00", sat: "19:00-24:00", sun: "19:00-24:00"
  },
  "baron": {
    mon: "20:00-26:00", tue: null, wed: "20:00-26:00",
    thu: "20:00-26:00", fri: "20:00-27:00", sat: "20:00-27:00", sun: "20:00-26:00"
  },
  "mahasan": null,
  "treekoff-watchane": {
    mon: "06:30-22:00", tue: "06:30-22:00", wed: "06:30-22:00",
    thu: "06:30-22:00", fri: "06:30-22:00", sat: "06:30-22:00", sun: "06:30-22:00"
  },
  "tree-town": {
    mon: null, tue: "09:00-22:00", wed: "09:00-22:00",
    thu: "09:00-22:00", fri: "09:00-22:00", sat: "09:00-22:00", sun: "09:00-22:00"
  },
  "common-grounds": {
    mon: "07:00-20:00", tue: "07:00-20:00", wed: "07:00-20:00",
    thu: "07:00-20:00", fri: "07:00-20:00", sat: "07:00-20:00", sun: null
  },
  "drip-1920s": {
    mon: "07:00-20:00", tue: "07:00-20:00", wed: "07:00-20:00",
    thu: "07:00-24:00", fri: "07:00-24:00", sat: "07:00-24:00", sun: "07:00-24:00"
  },
  "maomao-matcha": {
    mon: "07:30-16:30", tue: "07:30-16:30", wed: "07:30-16:30",
    thu: "07:30-16:30", fri: "07:30-16:30", sat: null, sun: "07:30-16:30"
  },
  "vte-night-market": {
    mon: "18:00-22:00", tue: "18:00-22:00", wed: "18:00-22:00",
    thu: "18:00-22:00", fri: "18:00-22:00", sat: "18:00-22:00", sun: "18:00-22:00"
  },
  "night-street": null,
  "farsai-cafe": {
    mon: "10:00-22:00", tue: "10:00-22:00", wed: "10:00-22:00",
    thu: "10:00-22:00", fri: "10:00-22:00", sat: "10:00-22:00", sun: "10:00-22:00"
  },
  "corebeer": {
    mon: "11:00-22:30", tue: "11:00-22:30", wed: "11:00-22:30",
    thu: "11:00-23:00", fri: "11:00-23:00", sat: "11:00-23:00", sun: "11:00-22:30"
  },
  "parkson-laos": {
    mon: "09:30-21:00", tue: "09:30-21:00", wed: "09:30-21:00",
    thu: "09:30-21:00", fri: "09:30-21:00", sat: "09:30-21:00", sun: "09:30-21:00"
  },
  "kokkok-mega-mall": null,
  "madame-cocktail": {
    mon: "18:00-25:00", tue: "18:00-25:00", wed: "18:00-25:00",
    thu: "18:00-25:00", fri: "18:00-25:00", sat: "18:00-25:00", sun: "18:00-25:00"
  },
  "tipsy-elephant": {
    mon: "17:00-24:00", tue: "17:00-24:00", wed: "17:00-24:00",
    thu: "17:00-24:00", fri: "17:00-24:00", sat: "17:00-24:00", sun: "17:00-24:00"
  },
  "stellar-bar": {
    mon: "17:00-24:00", tue: "17:00-24:00", wed: "17:00-24:00",
    thu: "17:00-24:00", fri: "17:00-24:00", sat: "17:00-24:00", sun: "17:00-24:00"
  },
  "blues-box": {
    mon: null, tue: "17:00-24:00", wed: "17:00-24:00",
    thu: "17:00-24:00", fri: "17:00-24:00", sat: "17:00-24:00", sun: "17:00-24:00"
  },
  "wind-west": {
    mon: "21:00-26:00", tue: "21:00-26:00", wed: "21:00-26:00",
    thu: "21:00-26:00", fri: "21:00-26:00", sat: "21:00-26:00", sun: "21:00-26:00"
  },
  "seventh-heaven": {
    mon: "16:30-22:30", tue: "16:30-22:30", wed: "16:30-22:30",
    thu: "16:30-22:30", fri: "16:30-22:30", sat: "16:30-22:30", sun: "16:30-22:30"
  },
  "sathiti-cafe": {
    mon: "07:00-18:00", tue: "07:00-18:00", wed: "07:00-18:00",
    thu: "07:00-18:00", fri: "07:00-18:00", sat: "07:00-18:00", sun: "07:00-18:00"
  },
  "anthophile": {
    mon: null,
    tue: "10:00-18:00", wed: "10:00-18:00", thu: "10:00-18:00",
    fri: "10:00-18:00", sat: "10:00-18:00", sun: "10:00-18:00"
  }
};
*/

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function parseHoursRange(str) {
  if (!str) return null;
  const [a, b] = str.split('-');
  const toMins = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  return { open: toMins(a), close: toMins(b) };
}

/* Vientiane is UTC+7 year-round (no DST) — shift the UTC clock and read it
   back with the UTC getters so this doesn't depend on the server's own TZ. */
function vientianeNow() {
  return new Date(Date.now() + 7 * 60 * 60 * 1000);
}

function isVenueOpen(hours) {
  if (!hours) return true;
  const vt = vientianeNow();
  const today = DAYS[vt.getUTCDay()];
  const yesterday = DAYS[(vt.getUTCDay() + 6) % 7];
  const mins = vt.getUTCHours() * 60 + vt.getUTCMinutes();

  const y = parseHoursRange(hours[yesterday]);
  if (y && y.close > 1440 && mins < y.close - 1440) return true;

  const t = parseHoursRange(hours[today]);
  if (!t) return false;
  if (mins < t.open) return false;
  if (mins < Math.min(t.close, 1440) || t.close > 1440) return true;
  return false;
}

export async function onRequest(context) {
  if (context.request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method not allowed' }, { status: 405 });
  }

  try {
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok: false, need_auth: true }, { status: 401 });

    const body = await context.request.json().catch(() => null);
    const venue_id = body ? body.venue_id : undefined;
    const lat = body ? body.lat : undefined;
    const lng = body ? body.lng : undefined;

    if (venue_id === undefined || venue_id === null ||
        lat === undefined || lat === null ||
        lng === undefined || lng === null) {
      return Response.json({ ok: false, error: 'missing venue_id, lat or lng' }, { status: 400 });
    }
    /* Real numbers in range, or no check-in. The geofence below is
       `distanceM > radiusM`, and haversine of a string is NaN, and
       `NaN > 150` is false — so {lat: "x", lng: "x"} passed it and checked
       in from anywhere, no location needed at all (reproduced 2026-09-15:
       25 embers and a badge, junk stored in checkins.lat/lng). The client
       always sends numbers, so nothing legitimate is refused. GPS itself
       is still client-reported and spoofable — see autonomous-run.md. */
    if (typeof venue_id !== 'string' ||
        typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
        typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return Response.json({ ok: false, error: 'venue_id must be text and lat/lng numbers' }, { status: 400 });
    }

    // lat/lng/name/hours read live from D1 (migrations/005_venues.sql) —
    // see the dead VENUE_COORDS/VENUE_HOURS comment above for the revert path
    const venueRow = await context.env.DB.prepare(
      'SELECT lat, lng, name, hours, type FROM venues WHERE id = ?'
    ).bind(venue_id).first();
    if (!venueRow) {
      return Response.json({ ok: false, error: 'unknown venue' }, { status: 404 });
    }
    // pending venues (migrations/009_pin_status.sql) have no lat/lng yet —
    // without this check, `null` coerces to 0 in the haversine arithmetic
    // below rather than throwing, silently computing "distance to Null
    // Island" and rejecting as too_far with a nonsense number. The frontend
    // never shows a check-in button for these (js/app.js openVenue()), so
    // this only matters against a direct/replayed request.
    if (venueRow.lat === null || venueRow.lng === null) {
      return Response.json({ ok: false, error: 'this venue has no confirmed location yet' }, { status: 400 });
    }
    const venue = { lat: venueRow.lat, lng: venueRow.lng, name: venueRow.name };
    const venueHours = venueRow.hours ? JSON.parse(venueRow.hours) : null;

    const configRows = await context.env.DB.prepare(
      `SELECT key, value FROM config WHERE key IN
       ('checkin_radius_m','ember_base','ember_new_venue','ember_repeat','ember_event','phai_thresholds')`
    ).all();
    const config = {};
    for (const row of configRows.results) config[row.key] = row.value;

    const radiusM = checkinRadiusFrom(config.checkin_radius_m);
    const emberNewVenue = config.ember_new_venue !== undefined ? Number(config.ember_new_venue) : 25;
    const emberRepeat = config.ember_repeat !== undefined ? Number(config.ember_repeat) : 5;
    const phaiThresholds = config.phai_thresholds
      ? JSON.parse(config.phai_thresholds)
      : [0, 100, 400, 1200, 3000];

    const distanceM = haversineMeters(lat, lng, venue.lat, venue.lng);
    if (distanceM > radiusM) {
      return Response.json({
        ok: false,
        too_far: true,
        distance_m: Math.round(distanceM),
        radius_m: radiusM,
      });
    }

    const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    const recentAtVenue = await context.env.DB.prepare(
      `SELECT id FROM checkins WHERE user_id = ? AND venue_id = ? AND created_at > ? LIMIT 1`
    ).bind(user.id, venue_id, fourHoursAgo).first();
    if (recentAtVenue) {
      return Response.json({ ok: false, already: true, message: 'already checked in here recently' });
    }

    const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    const tonightCount = await context.env.DB.prepare(
      `SELECT COUNT(*) as c FROM checkins WHERE user_id = ? AND created_at > ?`
    ).bind(user.id, sixHoursAgo).first();
    if (tonightCount.c >= 6) {
      return Response.json({ ok: false, limit: true, message: 'check-in limit reached for tonight' });
    }

    if (!isVenueOpen(venueHours)) {
      return Response.json({ ok: false, closed: true, message: 'that place is closed right now' });
    }

    const lastCheckin = await context.env.DB.prepare(
      `SELECT lat, lng, created_at FROM checkins WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`
    ).bind(user.id).first();
    // Two check-ins from one spot within half an hour: stops collecting
    // every venue in a cluster (Nam Phu, the riverside) from one chair.
    // Was an hour, which also stopped honest bar-hopping — Baron and
    // Mahasan are 6 m apart, and moving next door after a drink is the
    // whole point of the app. Half an hour is a drink.
    if (lastCheckin) {
      const minutesSince = (Date.now() - new Date(lastCheckin.created_at).getTime()) / 60000;
      if (minutesSince < 30) {
        const movedM = haversineMeters(lastCheckin.lat, lastCheckin.lng, lat, lng);
        if (movedM < 200) {
          const wait = Math.max(1, Math.ceil(30 - minutesSince));
          return Response.json({ ok: false, same_spot: true, message: `You just checked in nearby — try again in ${wait} min` });
        }
      }
    }

    const nowIso = new Date().toISOString();
    // months in Vientiane time, not UTC (see _time.js)
    const currentMonth = vtMonth();
    const [monthStart, monthEnd] = vtMonthRange(currentMonth);

    const priorVisits = await context.env.DB.prepare(
      `SELECT COUNT(*) as c FROM checkins WHERE user_id = ? AND venue_id = ?`
    ).bind(user.id, venue_id).first();
    const firstVisit = priorVisits.c === 0;

    const monthlyVisits = await context.env.DB.prepare(
      `SELECT COUNT(*) AS c FROM checkins WHERE user_id = ? AND venue_id = ? AND created_at >= ? AND created_at < ?`
    ).bind(user.id, venue_id, monthStart, monthEnd).first();

    let embersEarned;
    if (firstVisit) {
      embersEarned = emberNewVenue;
    } else if (monthlyVisits.c <= 2) {
      embersEarned = emberRepeat;
    } else if (monthlyVisits.c <= 6) {
      embersEarned = 2;
    } else {
      embersEarned = 1;
    }

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const dailyEmbers = await context.env.DB.prepare(
      `SELECT COALESCE(SUM(embers),0) AS s FROM checkins WHERE user_id = ? AND created_at > ?`
    ).bind(user.id, oneDayAgo).first();
    let capped = dailyEmbers.s >= 100;
    if (capped) embersEarned = 0;

    const heatBefore = await computeHeat(context.env.DB, user.id);

    /* The checks above are read-then-write: SELECT, decide, INSERT, as
       separate statements. Two requests fired together both read "no
       recent check-in here" and "under the nightly limit" and "under the
       daily ember cap" before either inserts, and both insert — so a script
       firing N requests at once could take N first-visit bonuses at one
       venue, past every cap. Here the three rules that limit farming are
       part of the INSERT itself, one statement, which D1 executes
       atomically: the row only goes in if no check-in at this venue in 4h,
       fewer than 6 in 6h, and the ember amount is re-decided against the
       daily sum at the moment of writing. The earlier checks stay only to
       choose the right message. NOT reproduced locally — wrangler's local
       runtime runs requests one at a time — so this closes a race that is
       plausible on production's concurrent isolates rather than one seen. */
    const inserted = await context.env.DB.prepare(
      `INSERT INTO checkins (user_id, venue_id, created_at, lat, lng, embers)
       SELECT ?, ?, ?, ?, ?,
              CASE WHEN (SELECT COALESCE(SUM(embers), 0) FROM checkins WHERE user_id = ? AND created_at > ?) >= 100
                   THEN 0 ELSE ? END
       WHERE NOT EXISTS (SELECT 1 FROM checkins WHERE user_id = ? AND venue_id = ? AND created_at > ?)
         AND (SELECT COUNT(*) FROM checkins WHERE user_id = ? AND created_at > ?) < 6`
    ).bind(
      user.id, venue_id, nowIso, lat, lng,
      user.id, oneDayAgo, embersEarned,
      user.id, venue_id, fourHoursAgo,
      user.id, sixHoursAgo
    ).run();
    // the privacy policy (legal/privacy.html) promises reported positions
    // are cleared after 90 days. Done here, on roughly 1 in 20 check-ins,
    // rather than on a schedule: no cron to set up, the table is small, and
    // a position can only outlive 90 days by as long as the app goes
    // without check-ins. Never allowed to fail the check-in itself.
    if (inserted.meta?.changes && Math.random() < 0.05) {
      try {
        const cutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
        await context.env.DB.prepare(
          'UPDATE checkins SET lat = NULL, lng = NULL WHERE lat IS NOT NULL AND created_at < ?'
        ).bind(cutoff).run();
        // "How is it right now?" answers (migrations/020) only matter for
        // 2 hours; the privacy policy says they're gone after 30 days
        const vibeCutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
        await context.env.DB.prepare('DELETE FROM vibe_reports WHERE created_at < ?').bind(vibeCutoff).run();
      } catch (e) { /* best effort */ }
    }
    if (!inserted.meta?.changes) {
      // lost a race with a concurrent check-in — say which rule it hit
      const again = await context.env.DB.prepare(
        `SELECT 1 FROM checkins WHERE user_id = ? AND venue_id = ? AND created_at > ? LIMIT 1`
      ).bind(user.id, venue_id, fourHoursAgo).first();
      return again
        ? Response.json({ ok: false, already: true, message: 'already checked in here recently' })
        : Response.json({ ok: false, limit: true, message: 'check-in limit reached for tonight' });
    }
    const insertedRow = await context.env.DB.prepare('SELECT embers FROM checkins WHERE id = ?')
      .bind(inserted.meta.last_row_id).first();
    if (insertedRow && insertedRow.embers !== embersEarned) { embersEarned = insertedRow.embers; capped = embersEarned === 0; }

    const { heat, heat_level } = await computeHeat(context.env.DB, user.id);

    const visitedRows = await context.env.DB.prepare(
      'SELECT DISTINCT venue_id FROM checkins WHERE user_id = ?'
    ).bind(user.id).all();
    const visitedVenueIds = visitedRows.results.map(r => r.venue_id);

    // incremented in place: this used to write back user.embers_total + n,
    // read when the request began, so two concurrent check-ins each wrote
    // their own total and one silently erased the other's embers
    //
    // Streak: same month → unchanged; the month straight after the last one
    // → +1; any longer gap → a fresh streak of 1. It used to be "+1 for any
    // new month", so a streak never broke — three months off and back again
    // still counted as an unbroken run.
    const previousMonth = prevMonthOf(currentMonth);
    await context.env.DB.prepare(
      `UPDATE users SET embers_total = embers_total + ?,
         streak_months = CASE
           WHEN last_checkin_month = ? THEN streak_months
           WHEN last_checkin_month = ? THEN streak_months + 1
           ELSE 1 END,
         last_checkin_month = ?
       WHERE id = ?`
    ).bind(embersEarned, currentMonth, previousMonth, currentMonth, user.id).run();

    // the monthly challenge (_challenges.js): +50 the first time this
    // month's is done. The primary key on user_challenges is what makes it
    // pay once even if two check-ins finish it at the same moment.
    // Guarded: if migration 019 hasn't reached this database yet, a
    // missing table must not turn a check-in that already went in into an
    // error (the 008/010 outages were exactly that shape).
    let challengeDone = null;
    const challenge = challengeFor(currentMonth);
    const thisMonth = await monthRows(context.env.DB, user.id, monthStart, monthEnd);
    const cp = challengeProgress(challenge, thisMonth);
    if (cp.have >= cp.need) try {
      const won = await context.env.DB.prepare(
        `INSERT OR IGNORE INTO user_challenges (user_id, month, challenge_id, completed_at, embers) VALUES (?, ?, ?, ?, ?)`
      ).bind(user.id, currentMonth, challenge.id, nowIso, CHALLENGE_EMBERS).run();
      if (won.meta?.changes > 0) {
        await context.env.DB.prepare('UPDATE users SET embers_total = embers_total + ? WHERE id = ?')
          .bind(CHALLENGE_EMBERS, user.id).run();
        challengeDone = { title: challenge.title, title_lo: challenge.title_lo, embers: CHALLENGE_EMBERS };
      }
    } catch (e) { console.error('challenge skipped (migration 019 applied?)', e); }

    const totals = await context.env.DB.prepare('SELECT embers_total, streak_months FROM users WHERE id = ?')
      .bind(user.id).first();
    const embersTotal = totals.embers_total;
    const streakMonths = totals.streak_months;

    const badgeCandidates = [];

    const totalCheckins = await context.env.DB.prepare(
      `SELECT COUNT(*) AS c FROM checkins WHERE user_id = ?`
    ).bind(user.id).first();
    if (totalCheckins.c === 1) badgeCandidates.push('first-fire');

    const distinctVenues = await context.env.DB.prepare(
      `SELECT COUNT(DISTINCT venue_id) AS c FROM checkins WHERE user_id = ?`
    ).bind(user.id).first();
    if (distinctVenues.c >= 10) badgeCandidates.push('explorer');

    if (priorVisits.c + 1 >= 5) badgeCandidates.push('regular');

    const vientianeHour = vientianeNow().getUTCHours();
    if (vientianeHour < 5) badgeCandidates.push('night-owl');

    const riversidePlaceholders = RIVERSIDE_VENUES.map(() => '?').join(',');
    const riversideVisits = await context.env.DB.prepare(
      `SELECT COUNT(DISTINCT venue_id) AS c FROM checkins WHERE user_id = ? AND venue_id IN (${riversidePlaceholders})`
    ).bind(user.id, ...RIVERSIDE_VENUES).first();
    if (riversideVisits.c >= 3) badgeCandidates.push('riverside');

    // the 019 badges
    const localNow = vientianeNow();
    const localHour = localNow.getUTCHours();
    const cafes = await context.env.DB.prepare(
      `SELECT COUNT(DISTINCT c.venue_id) AS c FROM checkins c JOIN venues v ON v.id = c.venue_id
       WHERE c.user_id = ? AND v.type = 'cafe'`
    ).bind(user.id).first();
    if (cafes.c >= 5) badgeCandidates.push('cafe-hunter');
    if (venueRow.type === 'bar') {
      // another bar, a different one, on the same night out
      const tonight = vtNight(nowIso);
      const barsTonight = new Set(thisMonth.concat(await recentBars())
        .filter(r => r.type === 'bar' && vtNight(r.created_at) === tonight)
        .map(r => r.venue_id));
      if (barsTonight.size >= 2) badgeCandidates.push('bar-hopper');
    }
    if (RIVERSIDE_VENUES.includes(venue_id) && localHour >= 17 && localHour < 19) badgeCandidates.push('sunset');
    if (venueRow.type === 'cafe' && localHour >= 5 && localHour < 9) badgeCandidates.push('early-bird');
    const allTimes = await context.env.DB.prepare('SELECT created_at FROM checkins WHERE user_id = ?').bind(user.id).all();
    if (new Set(allTimes.results.map(r => vtNight(r.created_at))).size >= 10) badgeCandidates.push('ten-nights');
    for (const n of [3, 6, 12]) if (streakMonths >= n) badgeCandidates.push(`streak-${n}`);

    // a night that started on the last evening of last month
    async function recentBars() {
      const since = new Date(Date.now() - 18 * 60 * 60 * 1000).toISOString();
      const r = await context.env.DB.prepare(
        `SELECT c.venue_id, c.created_at, v.type FROM checkins c JOIN venues v ON v.id = c.venue_id
         WHERE c.user_id = ? AND c.created_at > ?`
      ).bind(user.id, since).all();
      return r.results;
    }

    const newBadges = [];
    for (const code of badgeCandidates) {
      // a badge row that isn't seeded yet (migration 019 not run) fails its
      // foreign key; skip it rather than fail the check-in
      let insertResult;
      try {
        insertResult = await context.env.DB.prepare(
          `INSERT OR IGNORE INTO user_badges (user_id, badge_code, earned_at) VALUES (?, ?, ?)`
        ).bind(user.id, code, nowIso).run();
      } catch (e) { console.error(`badge ${code} skipped`, e); continue; }
      if (insertResult.meta?.changes > 0) {
        const badge = await context.env.DB.prepare(
          `SELECT code AS id, name, name_lo, icon FROM badges WHERE code = ?`
        ).bind(code).first();
        if (badge) newBadges.push(badge);
      }
    }

    // a regular here (functions/api/_regulars.js) as of this very check-in:
    // exactly the 5th in 180 days. The client asks, once, whether to show
    // their name on the place's regulars list (show_regular).
    const regularRow = await context.env.DB.prepare(
      'SELECT COUNT(*) AS c FROM checkins WHERE user_id = ? AND venue_id = ? AND created_at > ?'
    ).bind(user.id, venue_id, regularSince()).first();
    const visits180 = regularRow?.c || 0;

    let stageIndex = 0;
    for (let i = 0; i < phaiThresholds.length; i++) {
      if (embersTotal >= phaiThresholds[i]) stageIndex = i;
    }
    const phaiStage = PHAI_STAGES[stageIndex];

    return Response.json({
      ok: true,
      venue: venue.name,
      embers_earned: embersEarned,
      embers_total: embersTotal,
      first_visit: firstVisit,
      streak_months: streakMonths,
      phai_stage: phaiStage,
      heat,
      heat_level,
      prev_heat_level: heatBefore.heat_level,
      venue_checkins: priorVisits.c + 1,
      capped,
      new_badges: newBadges,
      challenge_done: challengeDone,
      visited_venue_ids: visitedVenueIds,
      checkin_at: nowIso,
      visits_180: visits180,
      became_regular: visits180 === REGULAR_VISITS,
      // undefined before migration 020 — the client treats that as "not asked"
      show_regular: user.show_regular === undefined ? null : !!user.show_regular,
    });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, error: "check-in failed" }, { status: 500 });
  }
}
