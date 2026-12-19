-- 026 (Dec 19 2026): Linshdee Support + the "listed" stage.
--
-- 1. venues.pin_status gains a third live value, 'listed': Kar has checked
--    an owner's submission and it shows in lists and search, but with no
--    map pin, Directions or check-in until he confirms the location
--    ('placed'). Free-text column (migrations/009), so no schema change for
--    the value itself.
-- 2. venues.dup_hint: JSON array of venue ids the duplicate check showed
--    the owner, who then said "it's a different place". Lets the admin
--    queue flag it instead of the overlap going unnoticed.
-- 3. support_threads / support_messages: one inbox for questions, listing
--    help, ownership claims and photo takedowns. user_id is NULL for the
--    signed-out "Message us" form, which leaves an email instead; Kar
--    answers those by email.
-- Run with --remote BEFORE deploying functions/api/support.js and the
-- venue-check / listed changes.
ALTER TABLE venues ADD COLUMN dup_hint TEXT;
CREATE TABLE support_threads (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id),
  email        TEXT,
  topic        TEXT NOT NULL,
  venue_id     TEXT,
  status       TEXT NOT NULL DEFAULT 'open',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  user_unread  INTEGER NOT NULL DEFAULT 0,
  admin_unread INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX support_threads_user ON support_threads(user_id, updated_at);
CREATE INDEX support_threads_updated ON support_threads(updated_at);
CREATE TABLE support_messages (
  id         INTEGER PRIMARY KEY,
  thread_id  INTEGER NOT NULL REFERENCES support_threads(id),
  from_admin INTEGER NOT NULL DEFAULT 0,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX support_messages_thread ON support_messages(thread_id, id);
