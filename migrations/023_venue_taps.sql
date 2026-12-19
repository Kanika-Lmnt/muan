-- 023: anonymous "intent to go" counts per venue (Dec 19 2026).
-- One row per venue per day per kind, holding a count. No user ID, no IP,
-- no device — just "someone tapped Directions for Status today". Used to
-- rank Recommended by what people actually head to, since most people
-- won't check in. Kinds: 'directions', 'call', 'maps'. The API only ever
-- exposes a 30-day total, and only once it reaches 3 (same rule as
-- people_30d). Run with --remote BEFORE deploying the code that reads it.
CREATE TABLE IF NOT EXISTS venue_taps (
  venue_id TEXT NOT NULL,
  day      TEXT NOT NULL,          -- YYYY-MM-DD, Vientiane time
  kind     TEXT NOT NULL,
  n        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (venue_id, day, kind)
);
CREATE INDEX IF NOT EXISTS venue_taps_day ON venue_taps(day);
