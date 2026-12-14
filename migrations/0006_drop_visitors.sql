-- The site no longer records its visitors (owner's decision, 2026-12-14): the visitor readings and visits go, and so do
-- the fingerprint, local id and address that guestbook signatures kept (0003_visitors.sql, 0004_guestbook_visitor.sql).
DROP INDEX IF EXISTS guestbook_by_fp;
ALTER TABLE guestbook DROP COLUMN fp;
ALTER TABLE guestbook DROP COLUMN lsid;
ALTER TABLE guestbook DROP COLUMN ip;
DROP TABLE IF EXISTS visits;
DROP TABLE IF EXISTS visitors;
DELETE FROM throttle WHERE key LIKE 'v:%' OR key LIKE 'guestbook:fp:%';
