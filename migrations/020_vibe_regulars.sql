-- 020: "How is it right now?" vibe reports, and the opt-in for showing your
-- name on a place's regulars.
--
-- DEPLOY ORDER (CLAUDE.md): run this against production BEFORE deploying the
-- code that reads it (functions/api/vibe.js, vibes-now.js, venue-stats.js,
-- checkin.js, me.js, me/regular-visibility.js, me/delete.js):
--   node scripts/run-migration.js migrations/020_vibe_regulars.sql
--   node scripts/check-schema.js
-- Run it once. The CREATEs are IF NOT EXISTS, but SQLite has no
-- "ADD COLUMN IF NOT EXISTS": a second run stops at the ALTER with
-- "duplicate column name: show_regular". That error on a re-run means it
-- was already applied, nothing more.

-- One answer per check-in to "How is it right now?", given straight after
-- checking in (or from the venue page while that check-in is under 3 hours
-- old — functions/api/vibe.js). Tied to the check-in, so only someone who
-- was actually there, by the server's location check, can describe it.
-- Shown to everyone for 2 hours, without names (functions/api/vibes-now.js);
-- rows older than 30 days are deleted (the purge in functions/api/checkin.js).
CREATE TABLE IF NOT EXISTS vibe_reports (
  checkin_id INTEGER PRIMARY KEY REFERENCES checkins(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_id   TEXT NOT NULL,
  crowd      TEXT NOT NULL CHECK (crowd IN ('quiet', 'lively', 'packed')),
  live_music INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vibe_reports_time ON vibe_reports(created_at);

-- A regular = 5 or more check-ins at one place in the last 180 days. Being
-- one is computed, never stored. What's stored is only whether this person
-- agreed to have their name shown on the place's page; 0 (private) until
-- they say yes.
ALTER TABLE users ADD COLUMN show_regular INTEGER NOT NULL DEFAULT 0;
