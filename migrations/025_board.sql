-- 025: the monthly board (Dec 19 2026). Opt-in: nobody appears on it until
-- they switch "Show me on the board" on (You tab, or on the board itself).
-- The privacy policy promised no public leaderboard; this keeps that true
-- for everyone who hasn't chosen it. Run with --remote BEFORE deploying
-- functions/api/board.js.
ALTER TABLE users ADD COLUMN on_board INTEGER NOT NULL DEFAULT 0;
