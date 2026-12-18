import { getSessionUser } from './_auth.js';
import { computeHeat } from './_heat.js';
import { isAdmin } from './_admin.js';
import { vtMonth, prevMonthOf, vtMonthRange, vtNight } from './_time.js';
import { challengeFor, monthRows as challengeRows, challengeProgress } from './_challenges.js';
import { REGULAR_VISITS, regularSince } from './_regulars.js';

export async function onRequest(context) {
  if (context.request.method !== 'GET')
    return Response.json({ ok:false, error:'method not allowed' }, { status:405 });
  try {
    const db = context.env.DB;
    const user = await getSessionUser(context);
    if (!user) return Response.json({ ok:true, signed_out:true });

    // months and nights in Vientiane time, not UTC (see _time.js)
    const month = vtMonth(); // YYYY-MM
    const [monthStart, monthEnd] = vtMonthRange(month);
    const monthRows = await db.prepare(
      'SELECT created_at FROM checkins WHERE user_id=? AND created_at >= ? AND created_at < ?'
    ).bind(user.id, monthStart, monthEnd).all();
    const nightsThisMonth = [...new Set(monthRows.results.map(r => vtNight(r.created_at)))];

    // for the progress page (openProgressSheet() in js/app.js): the latest
    // check-ins with what each paid, every month there was a check-in in
    // (the streak calendar), and this month's embers
    const recentRows = await db.prepare(
      'SELECT venue_id, created_at, embers FROM checkins WHERE user_id=? ORDER BY created_at DESC LIMIT 12'
    ).bind(user.id).all();
    const allTimes = await db.prepare(
      'SELECT created_at, embers FROM checkins WHERE user_id=?'
    ).bind(user.id).all();
    const nightsTotal = new Set(allTimes.results.map(r => vtNight(r.created_at))).size;
    const monthsActive = [...new Set(allTimes.results.map(r => vtMonth(new Date(r.created_at))))].sort();
    let embersMonth = allTimes.results
      .filter(r => r.created_at >= monthStart && r.created_at < monthEnd)
      .reduce((n, r) => n + (r.embers || 0), 0);

    // this month's challenge, and "How was it?" answers. Guarded so /api/me
    // still answers if migration 019 hasn't been applied yet.
    let challenge = null, reactions = {};
    try {
      const ch = challengeFor(month);
      const rowsM = await challengeRows(db, user.id, monthStart, monthEnd);
      const done = await db.prepare('SELECT embers FROM user_challenges WHERE user_id=? AND month=?')
        .bind(user.id, month).first();
      challenge = { ...challengeProgress(ch, rowsM), done: !!done, ends: monthEnd };
      if (done) embersMonth += done.embers;
      const rx = await db.prepare('SELECT venue_id, reaction, rank FROM user_reactions WHERE user_id=?')
        .bind(user.id).all();
      reactions = Object.fromEntries(rx.results.map(r => [r.venue_id, { reaction: r.reaction, rank: r.rank }]));
    } catch (e) { console.error('challenge/reactions skipped (migration 019 applied?)', e); }
    const venues = await db.prepare(
      'SELECT COUNT(DISTINCT venue_id) AS c FROM checkins WHERE user_id=?'
    ).bind(user.id).first();
    const venueCountRows = await db.prepare(
      'SELECT venue_id, COUNT(*) AS c, MAX(created_at) AS last FROM checkins WHERE user_id=? GROUP BY venue_id'
    ).bind(user.id).all();
    const total = await db.prepare(
      'SELECT COUNT(*) AS c FROM checkins WHERE user_id=?'
    ).bind(user.id).first();

    const badgeRows = await db.prepare(
      `SELECT b.code AS id, b.name, b.name_lo, b.icon, b.rule AS description, ub.earned_at
       FROM user_badges ub JOIN badges b ON b.code = ub.badge_code
       WHERE ub.user_id = ? ORDER BY ub.earned_at`
    ).bind(user.id).all();

    // every badge, earned or not, so the You screen can show what is still
    // to earn and how (the rule text) — a goal you can see is one you can
    // work towards
    const allBadges = await db.prepare(
      'SELECT code AS id, name, name_lo, icon, rule AS description FROM badges ORDER BY rowid'
    ).all();

    const cfgRows = await db.prepare(
      "SELECT key, value FROM config WHERE key IN ('phai_thresholds','ember_new_venue','ember_repeat')"
    ).all();
    const cfgMap = Object.fromEntries(cfgRows.results.map(r => [r.key, r.value]));
    const thresholds = JSON.parse(cfgMap.phai_thresholds || '[0,100,400,1200,3000]');
    const stages = ['ember','flicker','flame','blaze','naga'];
    let stage = 'ember';
    let nextStage = null, nextStageAt = null;
    thresholds.forEach((t,i) => { if (user.embers_total >= t) stage = stages[i]; });
    const si = stages.indexOf(stage);
    if (si + 1 < stages.length && thresholds[si + 1] !== undefined) {
      nextStage = stages[si + 1]; nextStageAt = thresholds[si + 1];
    }

    const { heat, heat_level } = await computeHeat(db, user.id);

    // the streak as it stands TODAY. users.streak_months is only written on a
    // check-in, so after a gap it still holds the old run; a streak whose
    // last month is neither this month nor last month has lapsed.
    const prevMonth = prevMonthOf(month);
    const lastMonth = user.last_checkin_month || null;
    const streakState = lastMonth === month ? 'safe'
      : lastMonth === prevMonth ? 'at_risk'
      : (user.streak_months || 0) > 0 ? 'lapsed' : 'none';
    const streakNow = streakState === 'safe' || streakState === 'at_risk' ? (user.streak_months || 0) : 0;

    // recap of LAST month, from its check-ins: nights out (distinct days),
    // check-ins, places visited for the first time ever, most-visited place
    const [prevStart, prevEnd] = vtMonthRange(prevMonth);
    const prevRows = await db.prepare(
      'SELECT venue_id, created_at FROM checkins WHERE user_id=? AND created_at >= ? AND created_at < ? ORDER BY created_at'
    ).bind(user.id, prevStart, prevEnd).all();
    let recap = null;
    if (prevRows.results.length) {
      const firsts = await db.prepare(
        'SELECT venue_id, MIN(created_at) AS first FROM checkins WHERE user_id=? GROUP BY venue_id'
      ).bind(user.id).all();
      const firstMonth = Object.fromEntries(firsts.results.map(r => [r.venue_id, vtMonth(new Date(r.first))]));
      const per = {};
      prevRows.results.forEach(r => { per[r.venue_id] = (per[r.venue_id] || 0) + 1; });
      const top = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
      recap = {
        month: prevMonth,
        nights: new Set(prevRows.results.map(r => vtNight(r.created_at))).size,
        checkins: prevRows.results.length,
        places: Object.keys(per).length,
        new_places: Object.keys(per).filter(id => firstMonth[id] === prevMonth).length,
        top_venue: top[0],
        top_count: top[1],
      };
    }

    // regulars (functions/api/_regulars.js): check-ins per place in the last
    // 180 days, for "2 of 5 visits to be a regular here" on the venue page,
    // and the places this person is a regular at now
    const v180 = await db.prepare(
      'SELECT venue_id, COUNT(*) AS c FROM checkins WHERE user_id=? AND created_at > ? GROUP BY venue_id'
    ).bind(user.id, regularSince()).all();
    const visits180 = Object.fromEntries(v180.results.map(r => [r.venue_id, r.c]));
    const regularVenues = v180.results.filter(r => r.c >= REGULAR_VISITS)
      .sort((a, b) => b.c - a.c).map(r => r.venue_id);

    const yearRecap = await buildYearRecap(context, db, user, regularVenues.length);

    // first-ever sign-in only; a returning account with real check-ins
    // (e.g. a new device) already knows what the flame is
    const showIntro = !user.intro_seen && (total?.c || 0) === 0;

    return Response.json({
      ok: true,
      show_intro: showIntro,
      // one-time first-open mood chooser (see showMoodIntro() in js/app.js)
      // — read only when this user is signed in; an anonymous visitor is
      // gated by localStorage instead (see migrations/014_mood_intro_seen.sql)
      mood_intro_seen: !!user.mood_intro_seen,
      // display-only — every admin write re-checks this same isAdmin() call
      // against the session's own user id server-side (see functions/api/
      // venues/[id]/approve.js, reject.js); a client can't grant itself
      // admin by faking this field, only by having a session that qualifies
      is_admin: isAdmin(context, user),
      handle: user.handle,
      avatar_url: user.avatar_url || null,
      embers_total: user.embers_total || 0,
      streak_months: user.streak_months || 0,
      phai_stage: stage,
      heat,
      heat_level,
      // the nights out this month (a night past midnight counts once)
      checkin_days: nightsThisMonth,
      recent: recentRows.results,
      months_active: monthsActive,
      nights_total: nightsTotal,
      embers_month: embersMonth,
      challenge,
      reactions,
      phai_thresholds: thresholds,
      venue_counts: Object.fromEntries(venueCountRows.results.map(r => [r.venue_id, r.c])),
      // last check-in per venue (ISO) — "your places" on the You screen
      venue_last: Object.fromEntries(venueCountRows.results.map(r => [r.venue_id, r.last])),
      stage_floor: thresholds[si] ?? 0,
      next_stage: nextStage,
      next_stage_at: nextStageAt,
      // the real per-check-in values from config, so the screen's "new
      // places earn more" line can never drift from what checkin.js pays
      ember_new_venue: Number(cfgMap.ember_new_venue ?? 25),
      ember_repeat: Number(cfgMap.ember_repeat ?? 5),
      all_badges: allBadges.results,
      streak_state: streakState,
      streak_now: streakNow,
      recap,
      year_recap: yearRecap,
      visits_180: visits180,
      regular_venues: regularVenues,
      regular_visits: REGULAR_VISITS,
      // null before migration 020 (no column yet): the client then never asks
      show_regular: user.show_regular === undefined ? null : !!user.show_regular,
      venues_explored: venues?.c || 0,
      total_checkins: total?.c || 0,
      badges: badgeRows.results,
      month
    });
  } catch (e) {
    console.error(e);
    return Response.json({ ok:false, error:'stats failed' }, { status:500 });
  }
}

/* The year in review ("Your 2026 in Vientiane", js/app.js openYearRecap()).
   Shown through December for the year that's ending and through January
   for the one just ended, then gone until next December. Kar (an admin)
   can see it any month with /api/me?preview_year=1, to check it before
   December comes. Needs 3 check-ins in the year; fewer and there's no
   story to tell, so this is null and the app shows nothing.
   Every number is counted from this person's own check-ins, in Vientiane
   time (_time.js). */
async function buildYearRecap(context, db, user, regularCount) {
  try {
    const nowMonth = vtMonth();
    let year = null;
    if (nowMonth.endsWith('-12')) year = Number(nowMonth.slice(0, 4));
    else if (nowMonth.endsWith('-01')) year = Number(nowMonth.slice(0, 4)) - 1;
    else if (new URL(context.request.url).searchParams.get('preview_year') === '1' && isAdmin(context, user)) {
      year = Number(nowMonth.slice(0, 4));
    }
    if (!year) return null;
    const start = vtMonthRange(`${year}-01`)[0];
    const end = vtMonthRange(`${year + 1}-01`)[0];
    const rows = (await db.prepare(
      `SELECT c.venue_id, c.created_at, c.embers, v.type FROM checkins c LEFT JOIN venues v ON v.id = c.venue_id
       WHERE c.user_id = ? AND c.created_at >= ? AND c.created_at < ? ORDER BY c.created_at`
    ).bind(user.id, start, end).all()).results;
    if (rows.length < 3) return null;

    const firsts = await db.prepare(
      'SELECT venue_id, MIN(created_at) AS first FROM checkins WHERE user_id=? GROUP BY venue_id'
    ).bind(user.id).all();
    const firstAt = Object.fromEntries(firsts.results.map(r => [r.venue_id, r.first]));

    const perVenue = {}, perType = {}, nightsByMonth = {};
    let latest = null;
    for (const r of rows) {
      perVenue[r.venue_id] = (perVenue[r.venue_id] || 0) + 1;
      if (r.type) perType[r.type] = (perType[r.type] || 0) + 1;
      const night = vtNight(r.created_at);
      (nightsByMonth[night.slice(0, 7)] ||= new Set()).add(night);
      // "latest night": the check-in furthest into the night, counting the
      // night from 6 am (so 1:40 am beats 11 pm, and 11 pm beats 7 pm)
      const local = new Date(new Date(r.created_at).getTime() + 7 * 3600 * 1000);
      const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
      const key = (mins - 360 + 1440) % 1440;
      if (!latest || key > latest.key) latest = { key, venue_id: r.venue_id, time: local.toISOString().slice(11, 16) };
    }
    const top = Object.entries(perVenue).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([venue_id, count]) => ({ venue_id, count }));
    const favType = Object.entries(perType).sort((a, b) => b[1] - a[1])[0] || null;
    const busiest = Object.entries(nightsByMonth).sort((a, b) => b[1].size - a[1].size)[0];

    let challengeEmbers = 0, badgesEarned = 0;
    try {
      const ch = await db.prepare("SELECT COALESCE(SUM(embers),0) AS s FROM user_challenges WHERE user_id=? AND month LIKE ?")
        .bind(user.id, `${year}-%`).first();
      challengeEmbers = ch?.s || 0;
      const b = await db.prepare('SELECT COUNT(*) AS c FROM user_badges WHERE user_id=? AND earned_at >= ? AND earned_at < ?')
        .bind(user.id, start, end).first();
      badgesEarned = b?.c || 0;
    } catch (e) { /* migration 019 not applied: leave them at 0 */ }
    const cityTotal = await db.prepare("SELECT COUNT(*) AS c FROM venues WHERE pin_status = 'placed'").first();

    return {
      year,
      nights: new Set(rows.map(r => vtNight(r.created_at))).size,
      checkins: rows.length,
      places: Object.keys(perVenue).length,
      new_places: Object.keys(perVenue).filter(id => firstAt[id] >= start && firstAt[id] < end).length,
      city_total: cityTotal?.c || 0,
      months_out: Object.keys(nightsByMonth).length,
      top,
      fav_type: favType ? { type: favType[0], count: favType[1] } : null,
      latest: latest ? { venue_id: latest.venue_id, time: latest.time } : null,
      busiest_month: busiest ? { month: busiest[0], nights: busiest[1].size } : null,
      embers: rows.reduce((n, r) => n + (r.embers || 0), 0) + challengeEmbers,
      badges: badgesEarned,
      regular_at: regularCount,
    };
  } catch (e) {
    console.error('year recap skipped', e);
    return null;
  }
}
