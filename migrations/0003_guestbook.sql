-- The globe's guestbook (same D1 database, avi-site-log; worker/guestbook/ reads and writes it). A signature is one
-- line, a name if one was given, and the spot on the globe the visitor clicked, to a tenth of a degree, which is
-- where its mark stands. Nothing about the request is kept. `visible = 0` takes one off the globe (the owner's
-- Remove) and keeps the row.
CREATE TABLE guestbook (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', line TEXT NOT NULL,
  lat REAL NOT NULL, lon REAL NOT NULL, visible INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL);
CREATE INDEX guestbook_list ON guestbook (visible, created DESC);
