-- 024: friends (Dec 19 2026). friendships already exists from schema.sql
-- (a < b, status 'pending' | 'accepted', muted_by_*), unused until now.
-- Adds who asked and when, a per-person invite code, and the one setting
-- friends depend on: whether your recent check-ins show to your friends.
-- On by default (Kar's call), switchable on You at any time.
-- Run with --remote BEFORE deploying functions/api/friends.js.
ALTER TABLE friendships ADD COLUMN requested_by INTEGER;
ALTER TABLE friendships ADD COLUMN created_at TEXT;
ALTER TABLE users ADD COLUMN share_with_friends INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN friend_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_friend_code ON users(friend_code);
CREATE INDEX IF NOT EXISTS friendships_b ON friendships(b);
