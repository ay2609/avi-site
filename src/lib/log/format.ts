/**
 * The log's one file format, shared by the build (src/lib/log/posts.ts reads
 * content/log/*.md), the editor (writes the same text) and the Worker (commits
 * it). Plain functions only — no Node, no DOM — so all three can import it.
 *
 * A published post is content/log/<slug>.md:
 *
 *   ---
 *   title: A title in sentence case
 *   date: 2026-12-10
 *   dek: An optional line under the title.
 *   ---
 *   The body, in Markdown, with no H1 (the title is the H1).
 *
 * In the editor a post is one document whose first line is `# Title`;
 * `docToParts` and `partsToDoc` move between the two.
 */

export interface PostMeta {
  title: string;
  /** YYYY-MM-DD, the day it was first published. */
  date: string;
  dek?: string;
}

/** Paths under /log that a post can't take as its slug. */
export const RESERVED_SLUGS = new Set(["write", "archive", "img", "feed", "feed.xml", "api"]);

/** Where a draft's pictures live before publishing, and where they're committed. */
export const DRAFT_MEDIA = "/api/log/media/";
export const PUBLISHED_MEDIA = "/log/img/";

/** `---` front matter of `key: value` lines, then the body. Unknown keys are ignored. */
export function parsePost(text: string): { meta: PostMeta; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const fields: Record<string, string> = {};
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const i = line.indexOf(":");
      if (i > 0) fields[line.slice(0, i).trim()] = unquote(line.slice(i + 1).trim());
    }
  }
  const body = m ? text.slice(m[0].length) : text;
  const meta: PostMeta = { title: fields.title ?? "Untitled", date: fields.date ?? "" };
  if (fields.dek) meta.dek = fields.dek;
  return { meta, body: body.replace(/^\s*\n/, "") };
}

export function serializePost(meta: PostMeta, body: string): string {
  const lines = ["---", `title: ${quote(meta.title)}`, `date: ${meta.date}`];
  if (meta.dek) lines.push(`dek: ${quote(meta.dek)}`);
  lines.push("---", "");
  return lines.join("\n") + body.trim() + "\n";
}

/** The editor's document → its title (the first `# ` line, if it leads) and the body under it. */
export function docToParts(doc: string): { title: string; body: string } {
  const m = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/.exec(doc);
  if (!m) return { title: "", body: doc.trim() };
  return { title: m[1].trim(), body: doc.slice(m[0].length).replace(/^\s*\n/, "").trim() };
}

export function partsToDoc(title: string, body: string): string {
  return `# ${title}\n\n${body.trim()}\n`;
}

/** "Notes on a Tiny Player!" → "notes-on-a-tiny-player". Never reserved, never empty. */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  if (!slug) return "untitled";
  return RESERVED_SLUGS.has(slug) ? `${slug}-post` : slug;
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 64 && !RESERVED_SLUGS.has(slug);
}

/** Words in a Markdown text, not counting its markup or image addresses. */
export function wordCount(md: string): number {
  const plain = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~\-]+/g, " ");
  return plain.split(/\s+/).filter(Boolean).length;
}

/** The draft pictures a body points at: ids with their extension, e.g. "k3j9x2.jpg". */
export function draftMediaRefs(body: string): string[] {
  const out = new Set<string>();
  const re = new RegExp(`${escapeRe(DRAFT_MEDIA)}([A-Za-z0-9_-]+\\.(?:jpg|jpeg|png|webp|gif))`, "g");
  for (const m of body.matchAll(re)) out.add(m[1]);
  return [...out];
}

/** The committed pictures a post file points at (/log/img/<id>.<ext>): their names, e.g. "k3j9x2.jpg". */
export function publishedMediaRefs(text: string): string[] {
  const out = new Set<string>();
  const re = new RegExp(`${escapeRe(PUBLISHED_MEDIA)}([A-Za-z0-9_-]+\\.(?:jpg|jpeg|png|webp|gif))`, "g");
  for (const m of text.matchAll(re)) out.add(m[1]);
  return [...out];
}

/** Points a body's draft pictures at where publishing commits them (public/log/img/). */
export function publishMediaRefs(body: string): string {
  return body.split(DRAFT_MEDIA).join(PUBLISHED_MEDIA);
}

/** Today as YYYY-MM-DD, in the writer's own time zone. */
export function today(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "2026-12-10" → "Dec 10, 2026", as the log's labels write a day. */
export function formatDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${month} ${d}, ${y}`;
}

function quote(s: string): string {
  return /^[\w ,.!?'’()&-]*$/.test(s) && !/^\s|\s$/.test(s) ? s : JSON.stringify(s);
}

function unquote(s: string): string {
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {}
  }
  return s;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
