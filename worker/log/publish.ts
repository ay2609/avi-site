/**
 * Publishing is one batch in D1: the post row (its body in Markdown, its
 * pictures pointed at /log/img/), the list of pictures it uses, a `publish`
 * version of the draft, and a bump of the public generation — so the blog
 * shows the change on its next request. Publishing again updates the same
 * row (the day it first went up is kept), moves it if the slug changed, and
 * puts a hidden post back on the blog with this text. There is no separate
 * unpublish: a post comes down by being hidden (visibility.ts), and a hidden
 * post can be deleted with its draft.
 */

import { docToParts, draftMediaRefs, isValidSlug, publishMediaRefs } from "../../src/lib/log/format";
import { checkId, loadDraft, pruneVersions } from "./drafts";
import { fail, json, readJson, type Ctx } from "./http";

const MAX_TITLE = 200;

export const BUMP_GEN = "UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'gen'";

export function validDate(date: unknown): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** POST /api/log/publish/<id> with `{slug, date, dek}`. */
export async function publish({ db, request }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  const body = await readJson(request, 8192);
  const slug = typeof body.slug === "string" ? body.slug : "";
  if (!isValidSlug(slug)) throw fail(400, "bad-slug");
  if (!validDate(body.date)) throw fail(400, "bad-date");
  const date = body.date;
  const dek = typeof body.dek === "string" ? body.dek.replace(/\s+/g, " ").trim() : "";
  if (dek.length > 300) throw fail(400, "dek-too-long");

  const draft = await loadDraft(db, id);
  if (!draft) throw fail(404, "not-found");
  const { title, body: text } = docToParts(draft.doc);
  if (!title) throw fail(400, "empty-title");
  if (title.length > MAX_TITLE) throw fail(400, "title-too-long");

  // The slug may already be another draft's post (the UNIQUE index below says so too, should two publishes race).
  const taken = await db
    .prepare("SELECT 1 AS one FROM posts WHERE slug = ? AND draft_id <> ?")
    .bind(slug, id)
    .first();
  if (taken) throw fail(409, "slug-taken");

  // Every picture the body uses must be one this editor uploaded.
  const refs = draftMediaRefs(text);
  if (refs.length) {
    const missing = await db
      .prepare(
        `SELECT j.value AS ref FROM json_each(?) j
         WHERE NOT EXISTS (SELECT 1 FROM media m WHERE m.id || '.' || m.ext = j.value) LIMIT 1`,
      )
      .bind(JSON.stringify(refs))
      .first();
    if (missing) throw fail(400, "missing-media");
  }

  const now = Math.max(Date.now(), draft.updated);
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO posts (draft_id, slug, title, date, dek, body, visible, published_at, first_published_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)
           ON CONFLICT (draft_id) DO UPDATE SET slug = excluded.slug, title = excluded.title, date = excluded.date,
             dek = excluded.dek, body = excluded.body, visible = 1, published_at = excluded.published_at`,
        )
        .bind(id, slug, title, date, dek, publishMediaRefs(text), now),
      db.prepare("DELETE FROM post_media WHERE draft_id = ?").bind(id),
      db
        .prepare(
          `INSERT OR IGNORE INTO post_media (draft_id, media)
           SELECT ?1, substr(value, 1, instr(value, '.') - 1) FROM json_each(?2)`,
        )
        .bind(id, JSON.stringify(refs)),
      db.prepare("INSERT INTO versions (draft_id, doc, created, reason) VALUES (?, ?, ?, 'publish')").bind(id, draft.doc, now),
      pruneVersions(db, id),
      db.prepare(BUMP_GEN),
    ]);
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message)) throw fail(409, "slug-taken");
    throw e;
  }
  return json({ url: `/log/${slug}`, published: { slug, date, dek, at: now } });
}
