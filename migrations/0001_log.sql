-- The log's tables (D1 database avi-site-log, binding DB). The Worker in worker/log/ writes them and
-- the public log pages are rendered from them. `meta.gen` is the public generation: whatever changes what
-- a visitor can see bumps it in the same batch, and every cached page is keyed on it.
CREATE TABLE drafts (id TEXT PRIMARY KEY, doc TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
  updated INTEGER NOT NULL, created INTEGER NOT NULL);                -- ms; `updated` is the save version (base)
CREATE TABLE posts (draft_id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  date TEXT NOT NULL, dek TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,  -- body = Markdown as published, /log/img/ refs
  visible INTEGER NOT NULL DEFAULT 1, published_at INTEGER NOT NULL, first_published_at INTEGER NOT NULL);
CREATE INDEX posts_list ON posts (visible, date DESC, slug);
CREATE TABLE post_media (draft_id TEXT NOT NULL, media TEXT NOT NULL, PRIMARY KEY (draft_id, media));
CREATE INDEX post_media_by_media ON post_media (media);
CREATE TABLE media (id TEXT PRIMARY KEY, ext TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL,
  created INTEGER NOT NULL);                                          -- the bytes are KV `media:<id>`
CREATE TABLE versions (id INTEGER PRIMARY KEY AUTOINCREMENT, draft_id TEXT NOT NULL, doc TEXT NOT NULL,
  created INTEGER NOT NULL, reason TEXT NOT NULL);                   -- save | publish | restore | aside | overwritten | import
CREATE INDEX versions_by_draft ON versions (draft_id, id DESC);
CREATE TABLE sessions (id TEXT PRIMARY KEY, created INTEGER NOT NULL, expires INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE throttle (key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO meta (key, value) VALUES ('gen', '1');
