-- Marks a guestbook signature as the owner's own: it carries the site's end mark (src/lib/icon/end-mark.ts) as its stamp
-- instead of one drawn from a stamp code. Set by hand: `UPDATE guestbook SET owner = 1 WHERE id = '<id>'`.
ALTER TABLE guestbook ADD COLUMN owner INTEGER NOT NULL DEFAULT 0;
