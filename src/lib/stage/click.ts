"use client";

import { useRef } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";

/**
 * How far a press may travel and still count as a click, in px. Past it the
 * press was a drag — the globe orbits on the page — and opens nothing.
 */
export const CLICK_SLOP = 6;

/**
 * A single click opens an article (Sep 29; it used to take a double-click or
 * the `OPEN — /<id> ↗` control). Spread the result onto whatever the reader
 * clicks. Two presses don't count as a click:
 *  - the end of a drag;
 *  - the second click of a double-click, which would push the route twice and
 *    leave Esc needing two presses to get home.
 * Enter opens too, for keyboard focus. Pass `undefined` to disable.
 *
 * On a link (the tiles are real links to their pages, Dec 7, so a click before
 * the page's script has started still opens the article), the link's own ways
 * stay the browser's: ⌘, Ctrl, Shift or a middle click open it in a new tab or
 * window. Any other click is the stage's, never a page load.
 *
 * Art laid over its link (the globe's layer covers the tile's <a>, so the link never sees the click) passes the
 * link's `href`, and a ⌘, Ctrl or Shift click or a middle click opens that in a new tab instead (Dec 12).
 */
export function useOpenOnClick(onOpen: (() => void) | undefined, href?: string) {
  const down = useRef<{ x: number; y: number } | null>(null);
  const elsewhere = (e: MouseEvent) => {
    if (!onOpen || !href || e.currentTarget instanceof HTMLAnchorElement) return false;
    const from = down.current;
    down.current = null;
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP) return true;
    e.preventDefault();
    window.open(href, "_blank", "noopener");
    return true;
  };
  return {
    onPointerDownCapture: (e: PointerEvent) => {
      down.current = { x: e.clientX, y: e.clientY };
    },
    onAuxClick: (e: MouseEvent) => {
      if (e.button === 1) elsewhere(e);
    },
    onClick: (e: MouseEvent) => {
      if ((e.metaKey || e.ctrlKey || e.shiftKey) && elsewhere(e)) return;
      const from = down.current;
      down.current = null;
      if (!onOpen) return;
      const link = e.currentTarget instanceof HTMLAnchorElement;
      if (link && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) return;
      e.preventDefault();
      if (e.detail > 1) return;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP) return;
      onOpen();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (!onOpen || e.key !== "Enter" || e.target !== e.currentTarget) return;
      e.preventDefault();
      onOpen();
    },
  };
}
