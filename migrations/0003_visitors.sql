-- Visitors (same D1 database, avi-site-log; worker/visitors/ writes them, /api/log/visitors reads them for the
-- dashboard at /visitors). A visitor is one browser fingerprint: the hash of the stable things a browser says about
-- itself (fp). `data` is the latest full reading, JSON: what the page measured plus what the Worker saw (address,
-- Cloudflare's place and TLS facts, headers). A visit is a page load after 30 minutes without one.
CREATE TABLE visitors (fp TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  visits INTEGER NOT NULL DEFAULT 1, hits INTEGER NOT NULL DEFAULT 1,
  ip TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '',
  last_path TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}');
CREATE INDEX visitors_recent ON visitors (last_seen DESC);
CREATE TABLE visits (id INTEGER PRIMARY KEY AUTOINCREMENT, fp TEXT NOT NULL, at INTEGER NOT NULL,
  path TEXT NOT NULL DEFAULT '', referrer TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '');
CREATE INDEX visits_by_fp ON visits (fp, at DESC);
