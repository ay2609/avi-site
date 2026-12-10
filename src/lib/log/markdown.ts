import { Marked, type Tokens } from "marked";

import { END_MARK_PATH, END_MARK_VIEW } from "@/lib/icon/end-mark";

/**
 * Markdown → HTML for the log: the same function renders a post at build time
 * and the editor's preview, so what's previewed is what's published. The HTML
 * is styled by `.log-prose` (src/app/(log)/log.css).
 *
 * Posts can come from the editor, which publishes straight to the site, so the
 * HTML is never more than Markdown makes: raw HTML in the text is shown as
 * text, and a link or picture may only point at http(s), mail or the site
 * itself (no `javascript:` or `data:`). Whoever holds the sign-in can change
 * the words, never add a script to the site.
 *
 * - A paragraph that's only a picture becomes a figure; the picture's title
 *   (`![alt](src "caption")`) is its caption.
 * - Links that leave the site open in a new tab.
 * - `endMark` closes the last paragraph with the end mark, as the letter on
 *   the front page ends (see EndMark.tsx: it means the end).
 */

const END_MARK_SVG =
  `<svg class="log-endmark" viewBox="0 0 ${END_MARK_VIEW} ${END_MARK_VIEW}" width="0.72em" height="0.72em" ` +
  `fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="${END_MARK_PATH}"/></svg>`;

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    paragraph({ tokens }: Tokens.Paragraph) {
      const only = tokens.filter((t) => !(t.type === "text" && !t.raw.trim()));
      if (only.length === 1 && only[0].type === "image") {
        const img = only[0] as Tokens.Image;
        const caption = img.title ? `<figcaption>${escapeHtml(img.title)}</figcaption>` : "";
        return `<figure>${imgTag(img)}${caption}</figure>\n`;
      }
      return `<p>${this.parser.parseInline(tokens)}</p>\n`;
    },
    image(img: Tokens.Image) {
      return imgTag(img);
    },
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      if (!safeUrl(href)) return text;
      const external = /^https?:\/\//.test(href) && !/^https?:\/\/(www\.)?aviyadava\.com/.test(href);
      const t = title ? ` title="${escapeHtml(title)}"` : "";
      const rel = external ? ` target="_blank" rel="noopener noreferrer"` : "";
      return `<a href="${escapeAttr(href)}"${t}${rel}>${text}</a>`;
    },
  },
});

function imgTag({ href, text }: Tokens.Image): string {
  if (!safeUrl(href)) return escapeHtml(text);
  return `<img src="${escapeAttr(href)}" alt="${escapeHtml(text)}" loading="lazy" decoding="async">`;
}

export function renderMarkdown(md: string, { endMark = false }: { endMark?: boolean } = {}): string {
  let html = (marked.parse(md, { async: false }) as string).trim();
  if (endMark) {
    html = html.endsWith("</p>")
      ? `${html.slice(0, -4)} ${END_MARK_SVG}</p>`
      : `${html}\n<p class="log-endmark-line">${END_MARK_SVG}</p>`;
  }
  return html;
}

/** The first paragraph as plain text, for a description or a feed's summary. */
export function excerpt(md: string, max = 200): string {
  const para = md
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !/^(#|!\[|```|>|[-*+] |\d+\. )/.test(p));
  if (!para) return "";
  const plain = para
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : plain;
}

/** http(s), mailto, or a path on this site (no scheme at all). Anything else — javascript:, data:, vbscript: — isn't a link. */
function safeUrl(href: string): boolean {
  const h = href.trim().replace(/[\u0000-\u001f\s]/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(h);
  return !scheme || ["http", "https", "mailto"].includes(scheme[1].toLowerCase());
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, "&quot;");
}
