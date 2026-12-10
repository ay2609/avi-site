/**
 * Hiding a post and showing it again. A post row has `visible`; hiding sets it
 * to 0 and showing sets it back, each in one batch with the bump of the public
 * generation, so the blog follows on its next request. The post keeps its row
 * and its pictures' links while hidden, and the draft keeps listing it (with
 * `hidden`). Nothing about it is reachable publicly while hidden — not the
 * page, the feed, the archive, nor its pictures, which are served only while
 * a visible post uses them.
 */

import { checkId } from "./drafts";
import { fail, json, readJson, type Ctx } from "./http";
import { BUMP_GEN } from "./publish";

/** POST /api/log/visibility/<id> with `{visible: boolean}`. */
export async function setVisibility({ db, request }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  const body = await readJson(request, 1024);
  if (typeof body.visible !== "boolean") throw fail(400, "bad-visible");
  const post = await db
    .prepare("SELECT slug, date, dek, visible, published_at FROM posts WHERE draft_id = ?")
    .bind(id)
    .first<{ slug: string; date: string; dek: string; visible: number; published_at: number }>();
  if (!post) {
    const draft = await db.prepare("SELECT 1 AS one FROM drafts WHERE id = ?").bind(id).first();
    throw draft ? fail(409, "not-published") : fail(404, "not-found");
  }
  const now = body.visible ? 1 : 0;
  if (post.visible === now) throw fail(409, now ? "already-visible" : "already-hidden");

  const results = await db.batch([
    db.prepare("UPDATE posts SET visible = ? WHERE draft_id = ? AND visible = ?").bind(now, id, post.visible),
    db.prepare(BUMP_GEN),
  ]);
  // Changed by another request between the read and the write: nothing moved.
  if (!results[0].meta.changes) throw fail(409, now ? "already-visible" : "already-hidden");
  return json({
    published: { slug: post.slug, date: post.date, dek: post.dek, at: post.published_at, ...(now ? {} : { hidden: true }) },
  });
}
