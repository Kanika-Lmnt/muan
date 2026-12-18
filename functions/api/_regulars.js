// What makes someone a "regular" at a place, in one spot so the venue page
// (venue-stats.js), the check-in moment (checkin.js) and You (me.js) can
// never disagree. Computed from check-ins every time; nothing stored.
//
// 5 check-ins at one place within the last 180 days. A check-in at the same
// place needs 4 hours between (checkin.js), so in practice that's 5
// separate visits. The 180-day window keeps it current: someone who went
// all the time last year and stopped isn't a regular any more.
export const REGULAR_VISITS = 5;
export const REGULAR_DAYS = 180;

// The regulars list on a place's page only appears once it has this many
// regulars in total — the same "at least 3" rule as people_30d in
// venues.js. With one or two, "regulars: Noy" would mostly be describing
// one person's routine, even with their consent.
export const MIN_REGULARS_SHOWN = 3;

export function regularSince() {
  return new Date(Date.now() - REGULAR_DAYS * 24 * 3600 * 1000).toISOString();
}
