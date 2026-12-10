import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { isValidSlug, parsePost, type PostMeta } from "./format";

/**
 * The log's published posts, read at build from content/log/<slug>.md (the
 * format is in format.ts). Server-only: it touches the disk, so the editor's
 * client code takes `format.ts` and `markdown.ts` and never this.
 */

export interface Post {
  slug: string;
  meta: PostMeta;
  body: string;
}

const DIR = join(process.cwd(), "content/log");

/** Every post, newest first by date and then by slug; a file whose name isn't a usable slug is skipped. */
export function allPosts(): Post[] {
  let files: string[] = [];
  try {
    files = readdirSync(DIR);
  } catch {}
  const posts: Post[] = [];
  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const slug = file.slice(0, -3);
    if (!isValidSlug(slug)) continue;
    const { meta, body } = parsePost(readFileSync(join(DIR, file), "utf8"));
    posts.push({ slug, meta, body });
  }
  return posts.sort((a, b) => b.meta.date.localeCompare(a.meta.date) || a.slug.localeCompare(b.slug));
}

export function getPost(slug: string): Post | undefined {
  return allPosts().find((p) => p.slug === slug);
}

/**
 * The slugs a static export builds. An empty list breaks `output: export`, so
 * a log with nothing in it still builds one placeholder page (which says so).
 */
export function slugParams(): { slug: string }[] {
  const posts = allPosts();
  return posts.length ? posts.map((p) => ({ slug: p.slug })) : [{ slug: "empty" }];
}
