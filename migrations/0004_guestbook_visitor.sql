-- Ties a guestbook signature to the visitor who left it (migrations/0003_visitors.sql): the browser's fingerprint and
-- local id as the page knew them when it signed (empty if the visitor reading hadn't been taken yet, or the device is
-- ignored), and the address it signed from, so a signature without a fingerprint can still be matched to a visit.
-- Rows signed before this have all three empty.
ALTER TABLE guestbook ADD COLUMN fp TEXT NOT NULL DEFAULT '';
ALTER TABLE guestbook ADD COLUMN lsid TEXT NOT NULL DEFAULT '';
ALTER TABLE guestbook ADD COLUMN ip TEXT NOT NULL DEFAULT '';
CREATE INDEX guestbook_by_fp ON guestbook (fp);
