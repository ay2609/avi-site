import { LABEL } from "../../components/furniture";
import { escapeHtml } from "../log/render";
import { rowsOf } from "./format";

/**
 * The picture diary's one page as a plain string, in the manner of the log's (src/lib/log/render.ts). The Worker
 * sets it into the shell `next build` writes (worker/site/pics.ts). Pure: no DOM, no Node, no React. Everything that
 * came from the writer (caption, references) is escaped here.
 *
 * A set is only its pictures (and its words, if it has any): no date, no link, no page of its own. On the page the
 * sets stack as cards (pics.css, PicsStack.tsx): each rides up to the top of the screen and stays, and the next one
 * slides up over it.
 */

/** One picture of a set: the full image and the small one, as `<id>.<ext>` references, and the full one's size. */
export interface PicItem {
  media: string;
  thumb: string;
  w: number;
  h: number;
}

/** What the page needs of a set. `rows` is digits ("122"); a set that doesn't fit it is laid out by default. */
export interface PicSet {
  id: string;
  date: string;
  caption: string;
  rows: string;
  items: PicItem[];
}

/** The first of these load straight away; the rest wait until they near the screen. */
const EAGER = 2;

const SRC = (ref: string) => `/pics/img/${ref}`;

const NOTHING = `<p class="${LABEL}">Nothing here yet.</p>`;

const size = (n: number) => Math.max(1, Math.round(Number(n)) || 1);

/**
 * A flex-grow that keeps every cell of a row the same height: the picture's own shape (width over height), scaled
 * by a thousand so that a row's grows add up to well over 1 and the row fills the column (a lone 3:4 picture with a
 * grow of 0.75 would take only three quarters of the free space).
 */
const grow = (w: number, h: number) => String(Math.max(1, Math.round((w / h) * 1000)));

/** One set: its rows of pictures (cells that share a row's height with no crop, 4px apart), then its words. */
export function setHtml(set: PicSet, eager = false): string {
  const rows = rowsOf(set.rows, set.items.length);
  let at = 0;
  const grid = rows
    .map((count) => {
      const cells = set.items
        .slice(at, (at += count))
        .map((p) => {
          const w = size(p.w);
          const h = size(p.h);
          return (
            `<div class="pics-cell" style="flex-grow:${grow(w, h)}">` +
            `<img src="${escapeHtml(SRC(p.media))}" width="${w}" height="${h}" alt="" ` +
            `loading="${eager ? "eager" : "lazy"}" decoding="async" style="aspect-ratio:${w}/${h}"></div>`
          );
        })
        .join("");
      return `<div class="pics-row">${cells}</div>`;
    })
    .join("");
  const words = set.items.length === 0;
  const caption = set.caption ? `<p class="pics-caption${words ? " pics-words" : ""}">${escapeHtml(set.caption)}</p>` : "";
  return `<article class="pics-set">${words ? "" : `<div class="pics-rows">${grid}</div>`}${caption}</article>`;
}

/** The page: every visible set, newest first, one card over the next. */
export function indexHtml(sets: PicSet[]): string {
  return (
    `<h1 class="sr-only">Pictures</h1>` +
    (sets.length === 0 ? NOTHING : `<div class="pics-stack">${sets.map((s, i) => setHtml(s, i < EAGER)).join("")}</div>`)
  );
}
