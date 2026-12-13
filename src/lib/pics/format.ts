/**
 * The picture diary's small rules, shared by the Worker (which validates a set before it is stored), the pages
 * (render.ts) and the editor: how a set's pictures are cut into rows, and how a day is written. Pure.
 */

/** The most pictures in one set, and the most in one row. */
export const MAX_ITEMS = 30;
export const MAX_PER_ROW = 3;

/** The longest caption, in characters. */
export const MAX_CAPTION = 1000;

/** A picture's reference in a set: `<media id>.<ext>`, as the `media` table and the editor's upload answer give it. */
export const REF_RE = /^[A-Za-z0-9_-]{8,40}\.(?:jpg|png|webp|gif)$/;

/** The largest width or height recorded for a picture, in pixels. */
export const MAX_SIDE = 20000;

/**
 * How many pictures go in each row, as digits ("122": one full-width, then two pairs; Tumblr's `photoset_layout`).
 * One picture is a row of one, two are a pair, three are one and a pair, and after that pairs, with a single on top
 * when the count is odd. A row of three is only ever chosen by hand.
 */
export function defaultRows(n: number): string {
  if (n <= 0) return "";
  return (n % 2 ? "1" : "") + "2".repeat(Math.floor(n / 2));
}

/** True if `rows` is digits 1–3 that add up to `n` pictures ("" only for none). */
export function validRows(rows: string, n: number): boolean {
  if (n === 0) return rows === "";
  if (!/^[1-3]+$/.test(rows)) return false;
  return [...rows].reduce((sum, d) => sum + Number(d), 0) === n;
}

/** The rows to lay `n` pictures out in: the set's own if they fit, else the default. */
export function rowsOf(rows: string, n: number): number[] {
  return [...(validRows(rows, n) ? rows : defaultRows(n))].map(Number);
}

/**
 * The rows with the seam after picture `i` (between it and the next) flipped: two rows that meet there become one
 * (if that makes at most three pictures), and a row that runs across it is cut in two. Unchanged when it can't be.
 */
export function toggleJoin(rows: string, n: number, i: number): string {
  const sizes = rowsOf(rows, n);
  let at = 0;
  for (let r = 0; r < sizes.length; r++) {
    const end = at + sizes[r];
    if (i === end - 1 && r + 1 < sizes.length) {
      if (sizes[r] + sizes[r + 1] > MAX_PER_ROW) return rows;
      return [...sizes.slice(0, r), sizes[r] + sizes[r + 1], ...sizes.slice(r + 2)].join("");
    }
    if (i >= at && i < end - 1) {
      const left = i - at + 1;
      return [...sizes.slice(0, r), left, sizes[r] - left, ...sizes.slice(r + 1)].join("");
    }
    at = end;
  }
  return rows;
}

/** The rows after picture `i` (of `n`) is taken out: its row is one shorter, and gone if it was alone. */
export function withoutPicture(rows: string, n: number, i: number): string {
  const sizes = rowsOf(rows, n);
  let at = 0;
  for (let r = 0; r < sizes.length; r++) {
    if (i < at + sizes[r]) {
      sizes[r]--;
      break;
    }
    at += sizes[r];
  }
  return sizes.filter((s) => s > 0).join("");
}

/** The rows after `k` pictures are added to the end of `n`: the ones already there keep theirs, the new ones get the default. */
export function withPictures(rows: string, n: number, k: number): string {
  return rowsOf(rows, n).join("") + defaultRows(k);
}
