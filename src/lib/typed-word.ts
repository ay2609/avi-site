"use client";

import { useEffect, useRef } from "react";

/** Each letter has this long after the last one. */
const GAP_MS = 1500;

/** Whether typing goes to a field: then the letters are text, not a way anywhere. */
function typing(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  return !!el && (el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable]"));
}

/**
 * Calls `onMatch` when `word` is typed anywhere on the page: its letters in a row, a second and a half apart
 * at most, with no field focused and no Ctrl, Meta or Alt held. A held key (repeat), an input method mid-
 * composition or any other key starts the count over; a wrong letter that is the word's first counts as the
 * start of a new try. Nothing is announced and nothing is prevented, so the keys still do what they did.
 * `onMatch` may change between renders without restarting the count; `word` is lowercase letters.
 */
export function useTypedWord(word: string, onMatch: () => void): void {
  const match = useRef(onMatch);
  useEffect(() => {
    match.current = onMatch;
  });

  useEffect(() => {
    let at = 0;
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) {
        at = 0;
        return;
      }
      const now = e.timeStamp;
      if (now - last > GAP_MS) at = 0;
      last = now;
      const key = e.key.toLowerCase();
      if (key === word[at]) at++;
      else at = key === word[0] ? 1 : 0;
      if (at === word.length) {
        at = 0;
        match.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [word]);
}
