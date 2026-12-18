-- 021: reviews — stars (1–5) and an optional comment, one per person per
-- place, open to every signed-in person on every placed venue.
--
-- DEPLOY ORDER (CLAUDE.md): run this against production BEFORE deploying the
-- code that reads it (functions/api/reviews.js, reviews/*.js, me/delete.js):
--   node scripts/run-migration.js migrations/021_reviews.sql
--   node scripts/check-schema.js
-- Every statement is IF NOT EXISTS, so running it twice is safe.
--
-- venues.rating / venues.review_count (017) stay the numbers the cards
-- show. The server now writes them, and only from this table:
-- refreshVenueRating() in functions/api/_reviews.js recomputes both from the
-- visible (hidden = 0) rows after every write. Still never filled from
-- Google or any other site.
CREATE TABLE IF NOT EXISTS reviews (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_id   TEXT NOT NULL,
  stars      INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body       TEXT,                       -- optional, max 500 chars (Worker)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  hidden     INTEGER NOT NULL DEFAULT 0, -- 1 after 3 reports, or by Kar
  UNIQUE (user_id, venue_id)
);
CREATE INDEX IF NOT EXISTS idx_reviews_venue ON reviews(venue_id, hidden, updated_at);

-- one report per person per review; three different people hide it until
-- Kar looks (functions/api/reviews/report.js)
CREATE TABLE IF NOT EXISTS review_reports (
  review_id   INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (review_id, reporter_id)
);
