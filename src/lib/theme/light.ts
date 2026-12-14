import { useSyncExternalStore } from "react";

import { sfx } from "@/lib/sound/sfx";

import { BEND_KEY, THEME_KEY } from "./prepaint";

/**
 * Light and dark, and the globe's bend that goes with them.
 *
 * The theme is `data-theme` on <html>, which swaps the CSS tokens
 * (globals.css); the WebGL scenes and the tinted ASCII subscribe and fade
 * their own colours over FLIP_S. A first visit is dark (Nov 4; it was light
 * from Nov 1, and followed the system before that); the switch, in the masthead and on every open article, picks one and it's remembered. The inline script in
 * the root layout applies it before the first paint (prepaint.ts) — keep the
 * two in step.
 *
 * The globe throws it too: it publishes its bend — 0 perspective, 1
 * orthographic — here whenever it moves, and crossing FLIP up flips to light,
 * crossing back under it to dark (Dec 12: one line, at halfway, where the
 * globe's own colours cross; the globe settles to one side or the other, so it
 * doesn't flicker there). The other way round, the switch bends the globe to
 * match: flat for light, round for dark.
 */
export type Theme = "dark" | "light";

const FLIP = 0.5;
/** How long the flip's cross-fade takes, s (the CSS side is in globals.css). */
export const FLIP_S = 0.3;

// --- The bend ---------------------------------------------------------------

let bend: number | null = null;

function savedBend(): number | null {
  try {
    const saved = window.localStorage.getItem(BEND_KEY);
    if (saved !== null) return Math.min(1, Math.max(0, Number(saved) || 0));
  } catch {}
  return null;
}

/** The bend to start from: the last one saved if it's on the theme's side of the line, else that side's end. */
function initialBend(): number {
  const light = getTheme() === "light";
  const saved = savedBend();
  if (saved !== null && saved >= 0.5 === light) return saved;
  return light ? 1 : 0;
}

export function getBend(): number {
  if (bend === null) bend = typeof window === "undefined" ? 0 : initialBend();
  return bend;
}

/**
 * The bend a new globe starts from: where the last one left it, unless the theme has changed to the other side
 * since, with no globe there to follow it (the switch on the log, or a page left mid-bend), then that side's end.
 */
export function startBend(): number {
  const b = getBend();
  if (typeof window !== "undefined" && b >= FLIP !== (getTheme() === "light")) bend = initialBend();
  return getBend();
}

export function setBend(next: number): void {
  const prev = getBend();
  bend = next;
  sfx.bend(next); // hums while it moves
  if (prev < FLIP && next >= FLIP) chooseTheme("light");
  else if (prev >= FLIP && next < FLIP) chooseTheme("dark");
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Remember where the bend is heading, once the wheel has stopped. */
export function saveBend(target: number): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      window.localStorage.setItem(BEND_KEY, String(target));
    } catch {}
  }, 250);
}

// --- The theme --------------------------------------------------------------

let theme: Theme | null = null;
const themeSubs = new Set<() => void>();
let flipTimer: ReturnType<typeof setTimeout> | undefined;

/** The reader's last pick — or, from before the switch, the side their saved bend was on. */
function remembered(): Theme | null {
  try {
    const t = window.localStorage.getItem(THEME_KEY);
    if (t === "light" || t === "dark") return t;
  } catch {}
  const b = savedBend();
  return b === null ? null : b >= 0.5 ? "light" : "dark";
}

export function getTheme(): Theme {
  if (theme === null) {
    if (typeof window === "undefined") return "dark";
    theme = remembered() ?? "dark";
  }
  return theme;
}

/** A bend across the line: the theme follows the globe, and it's remembered. */
function chooseTheme(next: Theme): void {
  setTheme(next);
  try {
    window.localStorage.setItem(THEME_KEY, next);
  } catch {}
}

/** The switch: the theme, remembered, and the globe bends to match. */
export function switchTheme(next: Theme): void {
  chooseTheme(next);
  requestBend(next);
}

const bendRequests = new Set<(to: number) => void>();

/** Bend the globe to a theme's end of the line (it eases there; see lib/globe/engine.ts). */
function requestBend(to: Theme): void {
  const target = to === "light" ? 1 : 0;
  saveBend(target);
  bendRequests.forEach((f) => f(target));
}

/** The globe listens here for the bend the switch asks for, 0 → 1. */
export function onBendRequest(f: (to: number) => void): () => void {
  bendRequests.add(f);
  return () => bendRequests.delete(f);
}

function setTheme(next: Theme): void {
  if (next === getTheme()) return;
  theme = next;
  const html = document.documentElement;
  html.classList.add("theme-flip");
  html.dataset.theme = next;
  clearTimeout(flipTimer);
  flipTimer = setTimeout(() => html.classList.remove("theme-flip"), FLIP_S * 1000 + 50);
  themeSubs.forEach((f) => f());
  sfx.lights(next); // the relay, and the tubes (or a whine down)
}

export function onTheme(f: () => void): () => void {
  themeSubs.add(f);
  return () => themeSubs.delete(f);
}

export function useTheme(): Theme {
  return useSyncExternalStore(onTheme, getTheme, () => "dark");
}

/**
 * A 0 → 1 dark-to-light amount that eases toward the theme over FLIP_S, for
 * colours that live outside CSS. Call `step(dt)` once a frame (dt in s); it
 * returns the amount and whether it moved.
 */
export function themeFader() {
  let t = getTheme() === "light" ? 1 : 0;
  return {
    step(dt: number): { t: number; moved: boolean } {
      const target = getTheme() === "light" ? 1 : 0;
      if (t === target) return { t, moved: false };
      const d = Math.max(dt, 0) / FLIP_S;
      t = target > t ? Math.min(target, t + d) : Math.max(target, t - d);
      return { t, moved: true };
    },
  };
}
