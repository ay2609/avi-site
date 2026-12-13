/**
 * What the public log may read from D1. Every query names `visible = 1` itself and takes its values through
 * `bind`, never through the SQL text: a draft, a hidden post or its picture has no query here that could return it.
 * The generation (`meta.gen`) is bumped by the editor's API with each change to what is public; pages are cached under it.
 */

import type { D1, KV } from "../log/http";
import type { ArchiveRow, PostParts } from "../../src/lib/log/render";

interface PostRow {
  slug: string;
  title: string;
  date: string;
  dek: string;
  body: string;
}

const parts = (r: PostRow): PostParts => ({
  slug: r.slug,
  meta: { title: r.title, date: r.date, ...(r.dek ? { dek: r.dek } : {}) },
  body: r.body,
});

/** The generation as digits, or null if it can't be read (the caller answers 503 rather than guess). */
export async function generation(db: D1): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM meta WHERE key = ?").bind("gen").first<{ value: string }>();
  const v = row?.value;
  return typeof v === "string" && /^[0-9]{1,15}$/.test(v) ? v : null;
}

/** The newest visible posts, whole: `limit` of them. */
export async function newest(db: D1, limit: number): Promise<PostParts[]> {
  const { results } = await db
    .prepare("SELECT slug, title, date, dek, body FROM posts WHERE visible = 1 ORDER BY date DESC, slug ASC LIMIT ?")
    .bind(limit)
    .all<PostRow>();
  return results.map(parts);
}

/** One visible post by slug; a hidden or missing one is null. */
export async function post(db: D1, slug: string): Promise<PostParts | null> {
  const r = await db
    .prepare("SELECT slug, title, date, dek, body FROM posts WHERE slug = ? AND visible = 1")
    .bind(slug)
    .first<PostRow>();
  return r ? parts(r) : null;
}

/** Every visible post's day, title and dek, newest first. */
export async function archive(db: D1): Promise<(ArchiveRow & { dek: string })[]> {
  const { results } = await db
    .prepare("SELECT slug, title, date, dek FROM posts WHERE visible = 1 ORDER BY date DESC, slug ASC")
    .all<ArchiveRow & { dek: string }>();
  return results;
}

export const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/**
 * A picture's bytes if it is public: its `media` row has this extension, and some visible post uses it.
 * Anything else, including a picture only a draft or a hidden post points at, is null.
 */
export async function publicMedia(db: D1, kv: KV, id: string, ext: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const row = await db
    .prepare(
      "SELECT m.type AS type FROM media m WHERE m.id = ? AND m.ext = ? AND EXISTS " +
        "(SELECT 1 FROM post_media pm JOIN posts p ON p.draft_id = pm.draft_id WHERE pm.media = m.id AND p.visible = 1)",
    )
    .bind(id, ext)
    .first<{ type: string }>();
  if (!row || !MEDIA_TYPES.has(row.type)) return null;
  const { value } = await kv.getWithMetadata<unknown>(`media:${id}`, "arrayBuffer");
  return value ? { bytes: value, type: row.type } : null;
}
