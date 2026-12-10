import { HIT, LABEL } from "../../components/furniture";
import { formatDate, type PostMeta } from "./format";
import { renderMarkdown } from "./markdown";

/**
 * The log's pages as plain strings: one post, the index, the archive. The Worker sets them into the shells
 * `next build` writes (worker/site/), and the editor's preview sets one post through <Post>, which is only a
 * wrapper around `postHtml`, so what's previewed is exactly what's published. Pure: no DOM, no Node, no React.
 * Everything that came from a writer (title, dek, date, slug) is escaped here; the body is Markdown's own safe
 * HTML (markdown.ts).
 */

/** What the pages need of a post. */
export interface PostParts {
  slug: string;
  meta: PostMeta;
  body: string;
}

/** The archive's rows: a post without its body. */
export interface ArchiveRow {
  slug: string;
  title: string;
  date: string;
}

/** How many posts the index sets in full; the rest are in the archive. */
export const INDEX_SHOWN = 5;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const NOTHING = `<p class="${LABEL}">Nothing here yet.</p>`;

/**
 * One post as the log sets it: date label, title, dek, then the body (`bodyHtml`, already rendered). The index
 * stacks several (each date and title a link to its own page, `link`); a permalink shows one, with its title as
 * the page's heading.
 */
export function articleHtml(slug: string, meta: PostMeta, bodyHtml: string, link = false): string {
  const href = `/log/${escapeHtml(slug)}`;
  const tag = link ? "h2" : "h1";
  const date = `<time datetime="${escapeHtml(meta.date)}">${escapeHtml(formatDate(meta.date))}</time>`;
  const label = link ? `<a class="transition-colors hover:text-bone" href="${href}">${date}</a>` : date;
  const title = link
    ? `<a class="transition-colors hover:text-dim" href="${href}">${escapeHtml(meta.title)}</a>`
    : escapeHtml(meta.title);
  const dek = meta.dek ? `<p class="log-dek font-text-ui">${escapeHtml(meta.dek)}</p>` : "";
  return (
    `<article class="log-post"><header><p class="${LABEL}">${label}</p>` +
    `<${tag} class="log-title font-serif-ui">${title}</${tag}>${dek}</header>` +
    `<div class="log-prose">${bodyHtml}</div></article>`
  );
}

/** A post from its Markdown, closing on the end mark. */
export function postHtml(p: PostParts, { link = false }: { link?: boolean } = {}): string {
  return articleHtml(p.slug, p.meta, renderMarkdown(p.body, { endMark: true }), link);
}

/** A post's own page: the post, then the way back to the log. */
export function postPageHtml(p: PostParts): string {
  return (
    postHtml(p) +
    `<footer class="log-foot"><a class="${LABEL} ${HIT} transition-colors hover:text-bone" href="/log">← Log</a></footer>`
  );
}

/** The log's front: the newest posts (already the visible ones, newest first), whole, one under another. */
export function indexHtml(posts: PostParts[], more: boolean): string {
  return (
    `<h1 class="sr-only">Log</h1>` +
    posts.slice(0, INDEX_SHOWN).map((p) => postHtml(p, { link: true })).join("") +
    (posts.length === 0 ? NOTHING : "") +
    (more
      ? `<footer class="log-foot"><a class="${LABEL} ${HIT} transition-colors hover:text-bone" href="/log/archive">Archive →</a></footer>`
      : "")
  );
}

/** Every post: its day and its title, newest first. */
export function archiveHtml(rows: ArchiveRow[]): string {
  const items = rows
    .map(
      (r) =>
        `<li><time datetime="${escapeHtml(r.date)}" class="${LABEL}">${escapeHtml(formatDate(r.date))}</time>` +
        `<a class="font-text-ui transition-colors hover:text-dim" href="/log/${escapeHtml(r.slug)}">${escapeHtml(r.title)}</a></li>`,
    )
    .join("");
  return `<h1 class="sr-only">Archive</h1>${rows.length === 0 ? NOTHING : ""}<ul class="log-archive">${items}</ul>`;
}
