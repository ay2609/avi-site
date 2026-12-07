/**
 * The motion engine for the stage, on GSAP.
 *
 * One transition, both directions (Dec 7, the owner's pick of four calmer drafts: "hero"). Only the art travels,
 * from its slot on the page to its box on the stage; everything else fades. The page fades away under the art as
 * the stage (its ground, rules, bands and side fields) fades in, and the article's words come in a block at a time,
 * rising a few px, as the art settles: nothing types, and nothing sweeps across the page. It moves on the click.
 *
 *   OPEN   0     art flies                                     0.5   "stage" (STAGE_BEZIER)
 *          0     page fades out · stage fades in                0.3
 *          0.16  the words, a block at a time (≤ 0.04 s apart)  0.42
 *   CLOSE  the art flies home at 1.2× speed as the stage fades out and the page fades back in.
 *
 * Before it: an iris (the stage's frame widening from the slot, Sep–Dec) with the headline flying and the words
 * typing in; Dec 3–4 it moved on the click instead of after 0.08 s + 0.8 s of expo.inOut.
 */
import gsap from "gsap";
import { CustomEase } from "gsap/CustomEase";
import { Flip } from "gsap/Flip";
import { SplitText } from "gsap/SplitText";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(Flip, SplitText, CustomEase, useGSAP);

/** The flight's curve: off the mark at once, half way by a fifth of the time, then a long settle. */
export const STAGE_BEZIER = [0.2, 0, 0, 1] as const;
/** The same curve for CSS transitions that travel with the flight. */
export const STAGE_CSS = `cubic-bezier(${STAGE_BEZIER.join(", ")})`;
CustomEase.create("stage", `M0,0 C${STAGE_BEZIER[0]},${STAGE_BEZIER[1]} ${STAGE_BEZIER[2]},${STAGE_BEZIER[3]} 1,1`);

export { gsap, Flip, SplitText, useGSAP };

// Dev only: lets the console drive the ticker by hand, which is how the
// transition is verified from a browser whose tab is hidden.
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
  (window as unknown as { __gsap?: unknown }).__gsap = { gsap };
}

export const EASE = {
  travel: "stage",
  arrive: "expo.out",
  leave: "expo.in",
} as const;

export const T = {
  /** The art's flight. */
  fly: 0.5,
  /** The page out and the stage in. */
  fade: 0.3,
  /** Each block of words in, and when they start. */
  words: 0.42,
  wordsAt: 0.16,
  closeSpeed: 1.2,
  flyAt: 0,
} as const;

/** Gutter between the expanded globe and the viewport edge — the label bands live here. */
export const STAGE_GUTTER = 64;
/** Below this viewport width the side gutters shrink to the site's inset; the spines hide. */
export const NARROW = 640;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const box = (r: DOMRect): Box => ({
  top: r.top,
  left: r.left,
  width: r.width,
  height: r.height,
});

/** On a phone, how far an article with words to read sits from the top: the band with Back in it. */
export const PHONE_BAND = 44;
/** Shorter than this (a phone on its side), an article with words takes the whole width, whatever its aspect. */
const SHORT = 480;

/**
 * Where an article sits when expanded: the largest box of the given aspect
 * (width / height) that fits inside the gutters, centred. One with words to
 * read (`reads`) sits at the top of a phone, with the rest of the screen for
 * them, and on a short screen fills the width so they can sit beside the art.
 * `foot` keeps room under the box, for what sits below the art; on a short
 * screen the box keeps its shape at the left, with that beside it instead.
 */
export function stageBox(aspect = 1, reads = false, foot = 0): Box {
  const narrow = window.innerWidth < NARROW;
  const gutterX = narrow ? 16 : STAGE_GUTTER;
  const maxW = Math.max(120, window.innerWidth - gutterX * 2);
  const maxH = Math.max(120, window.innerHeight - STAGE_GUTTER * 2);
  if (reads && narrow) {
    return { top: PHONE_BAND, left: gutterX, width: maxW, height: maxW / aspect };
  }
  if (reads && window.innerHeight < SHORT) {
    if (!foot) return { top: STAGE_GUTTER, left: gutterX, width: maxW, height: maxH };
    const side = Math.max(120, window.innerHeight - PHONE_BAND - 12);
    return { top: PHONE_BAND, left: 16, width: side, height: side };
  }
  if (foot) {
    const room = Math.max(120, window.innerHeight - STAGE_GUTTER - foot);
    const width = Math.min(maxW, room * aspect);
    const height = width / aspect;
    return { top: STAGE_GUTTER + (room - height) / 2, left: (window.innerWidth - width) / 2, width, height };
  }
  const width = Math.min(maxW, maxH * aspect);
  const height = width / aspect;
  return {
    top: (window.innerHeight - height) / 2,
    left: (window.innerWidth - width) / 2,
    width,
    height,
  };
}

/**
 * Pin an element to a viewport box. "doc" keeps it in the document (it
 * scrolls with the page); "fixed" pins it to the viewport.
 */
export function place(el: HTMLElement, b: Box, mode: "doc" | "fixed"): void {
  const sy = mode === "doc" ? window.scrollY : 0;
  const sx = mode === "doc" ? window.scrollX : 0;
  Object.assign(el.style, {
    position: mode === "doc" ? "absolute" : "fixed",
    top: `${b.top + sy}px`,
    left: `${b.left + sx}px`,
    width: `${b.width}px`,
    height: `${b.height}px`,
    visibility: "visible",
  });
}

/**
 * The transform that draws an element placed at `to` over `from` instead (origin top left). Art drawn on a canvas
 * flies this way: it's placed at its stage size once and scaled, so its canvas is sized once and keeps drawing,
 * rather than being resized, and wiped, every frame.
 */
export function boxTransform(from: Box, to: Box) {
  return {
    x: from.left - to.left,
    y: from.top - to.top,
    scaleX: from.width / to.width,
    scaleY: from.height / to.height,
    transformOrigin: "0 0",
  };
}

/** `clip-path: inset(...)` that shows only `b`. */
export function insetTo(b: Box): string {
  const r = window.innerWidth - (b.left + b.width);
  const btm = window.innerHeight - (b.top + b.height);
  return `inset(${b.top}px ${r}px ${btm}px ${b.left}px)`;
}

export const INSET_NONE = "inset(0px 0px 0px 0px)";
