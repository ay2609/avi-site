"use client";

import { useEffect } from "react";

/**
 * The stacking cards' one piece that CSS can't do alone (pics.css): a set taller than the screen must scroll until
 * its bottom is in view before it stays, or its lower pictures would be covered before anyone saw them. Each set's
 * sticky `top` is the screen's height less its own, or 0 for a set that fits. Set again whenever a set or the
 * screen changes size (pictures arriving, a phone turning, a browser's bars coming and going).
 */
export default function PicsStack() {
  useEffect(() => {
    const sets = [...document.querySelectorAll<HTMLElement>(".pics-set")];
    if (!sets.length) return;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const screen = window.innerHeight;
        for (const el of sets) el.style.top = `${Math.min(0, Math.floor(screen - el.offsetHeight))}px`;
      });
    };
    place();
    const watch = new ResizeObserver(place);
    for (const el of sets) watch.observe(el);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      window.removeEventListener("resize", place);
    };
  }, []);
  return null;
}
