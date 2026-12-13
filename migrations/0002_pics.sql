-- The picture diary's tables (same D1 database, avi-site-log; worker/log/pics.ts writes them, /pics is rendered from
-- them). Its pictures are the log's own: rows of `media` and KV `media:<id>`. A set is one post: a few pictures laid
-- out in rows and/or a line of words. Whatever changes what a visitor can see bumps `meta.gen` in the same batch.
CREATE TABLE pic_sets (id TEXT PRIMARY KEY, date TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '',
  rows TEXT NOT NULL DEFAULT '',                                        -- digits 1-3, pictures per row ("122"); '' with none
  visible INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX pic_sets_list ON pic_sets (visible, date DESC, created DESC);
CREATE TABLE pic_items (set_id TEXT NOT NULL, pos INTEGER NOT NULL, media TEXT NOT NULL, thumb TEXT NOT NULL,
  w INTEGER NOT NULL, h INTEGER NOT NULL, PRIMARY KEY (set_id, pos));  -- media, thumb: `<id>.<ext>` of `media` rows
CREATE INDEX pic_items_by_media ON pic_items (media);
CREATE INDEX pic_items_by_thumb ON pic_items (thumb);
