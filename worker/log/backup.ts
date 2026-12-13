/**
 * Everything the log holds (and the picture diary's sets, and the globe's guestbook), as JSON, for the editor's
 * "Export all" (signed in) and for the owner's backup job (bearer token only; see auth.ts). The
 * pictures' bytes are not in the JSON: the `media` list names them, and
 * /backup/media/<id>.<ext> serves each to the bearer. Sessions, throttles and
 * the generation are left out — they are not the writing.
 */

import { fail, json, type Ctx, type D1 } from "./http";
import { mediaResponse } from "./media";

/** The whole export. Timestamps are milliseconds; `visible` is 1 or 0 as in the table. */
export async function exportAll(db: D1) {
  const [drafts, posts, versions, media, picSets, picItems, guestbook] = await db.batch([
    db.prepare("SELECT id, doc, updated, created FROM drafts ORDER BY created, id"),
    db.prepare(
      `SELECT draft_id, slug, title, date, dek, body, visible, published_at, first_published_at
       FROM posts ORDER BY first_published_at, draft_id`,
    ),
    db.prepare("SELECT id, draft_id, doc, created, reason FROM versions ORDER BY id"),
    db.prepare("SELECT id, ext, type, bytes, created FROM media ORDER BY created, id"),
    db.prepare("SELECT id, date, caption, rows, visible, created, updated FROM pic_sets ORDER BY created, id"),
    db.prepare("SELECT set_id, pos, media, thumb, w, h FROM pic_items ORDER BY set_id, pos"),
    db.prepare("SELECT id, name, line, lat, lon, visible, created FROM guestbook ORDER BY created, id"),
  ]);
  return {
    exported: Date.now(),
    drafts: drafts.results,
    posts: posts.results,
    versions: versions.results,
    media: media.results,
    pic_sets: picSets.results,
    pic_items: picItems.results,
    guestbook: guestbook.results,
  };
}

/** GET /export (signed in) and GET /backup (bearer). */
export async function dump({ db }: Ctx): Promise<Response> {
  return json(await exportAll(db));
}

/** GET /backup/media/<id>.<ext> (bearer) */
export function backupMedia({ db, kv }: Ctx, [ref]: string[]): Promise<Response> {
  if (!ref) throw fail(404, "not-found");
  return mediaResponse(db, kv, ref, "no-store");
}
