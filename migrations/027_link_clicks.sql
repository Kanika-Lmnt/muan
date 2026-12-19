-- 027 (Dec 19 2026): counts for the short links put in ads and bios
-- (linshdee.com/tt -> /go/tiktok, see functions/go/[src].js). One row per
-- source per Vientiane day; nothing about the person who clicked is stored.
-- Run with --remote BEFORE deploying functions/go/.
CREATE TABLE link_clicks (
  src TEXT NOT NULL,
  day TEXT NOT NULL,
  n   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (src, day)
);
