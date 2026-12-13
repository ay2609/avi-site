"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

import { swipe } from "@/lib/stage/swipe";
import { useTypedWord } from "@/lib/typed-word";

/** A tap is down and up within this; taps in a row are within `NEXT_MS` and `NEXT_PX` of the one before. */
const TAP_MS = 300;
const NEXT_MS = 350;
const NEXT_PX = 40;
/** A finger that drifts further than this is scrolling, not tapping. */
const SLOP_PX = 10;

/** Whether a touch lands on something that does a thing of its own: a link, a control, a field, a canvas. */
const active = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest("a, button, input, textarea, select, label, canvas, [contenteditable], [role=button]");

/**
 * The front page's ways into the log and the pictures, which nothing on the page shows. With a keyboard, on the
 * front page or with a project open: type the letters b l o g, or p i c s. With a finger, on the front page itself:
 * tap twice on any spot that isn't a link or a control for the log, three times for the pictures (after a second tap
 * it waits a moment for a third). Either way the page slides away as it does from the log's own way back. It renders
 * nothing.
 */
export default function BlogKeys() {
  const router = useRouter();
  const pathname = usePathname();
  useTypedWord("blog", () => swipe(router, "/log", "forward"));
  useTypedWord("pics", () => swipe(router, "/pics", "forward"));

  useEffect(() => {
    if (pathname !== "/") return;
    let down: { x: number; y: number; t: number } | null = null;
    let last: { x: number; y: number; t: number } | null = null;
    let count = 0;
    let timer: number | undefined;
    const go = (n: number) => {
      window.clearTimeout(timer);
      count = 0;
      last = null;
      if (n === 2) swipe(router, "/log", "forward");
      if (n === 3) swipe(router, "/pics", "forward");
    };
    const reset = () => {
      window.clearTimeout(timer);
      down = null;
      last = null;
      count = 0;
    };
    const onDown = (e: PointerEvent) => {
      down = e.pointerType === "touch" && e.isPrimary && !active(e.target) ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
      if (!down) reset();
    };
    const onMove = (e: PointerEvent) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > SLOP_PX) reset();
    };
    const onUp = (e: PointerEvent) => {
      const t = down;
      down = null;
      if (!t || e.timeStamp - t.t > TAP_MS) return reset();
      const follows = last && t.t - last.t < NEXT_MS && Math.hypot(t.x - last.x, t.y - last.y) < NEXT_PX;
      count = follows ? count + 1 : 1;
      last = t;
      window.clearTimeout(timer);
      if (count >= 3) go(3);
      else if (count === 2) timer = window.setTimeout(() => go(2), NEXT_MS);
    };
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", reset, { passive: true });
    window.addEventListener("scroll", reset, { passive: true, capture: true });
    return () => {
      reset();
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", reset);
      window.removeEventListener("scroll", reset, true);
    };
  }, [pathname, router]);

  return null;
}
