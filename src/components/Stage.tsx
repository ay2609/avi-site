"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import Newspaper from "@/components/Newspaper";
import Backdrop, { BACKDROP, spotFor } from "@/components/Backdrop";
import LiveIcon from "@/components/LiveIcon";
import SoundBoard from "@/components/SoundBoard";
import StageChrome from "@/components/StageChrome";
import FractalArticle from "@/components/FractalArticle";
import TeardownArticle from "@/components/TeardownArticle";
import GlobeCanvas from "@/lib/globe/GlobeCanvas";
import OutboxArticle from "@/components/OutboxArticle";
import CameraArticle from "@/components/CameraArticle";
import { ATTRACTORS, FRACTALS } from "@/lib/fractals/chapters";
import { DRONE } from "@/lib/drone/chapters";
import { PLAYER } from "@/lib/player/chapters";
import { WATCH } from "@/lib/watch/chapters";
import { ARTICLES, ARTICLE_IDS, type ArticleId, articleForPath } from "@/lib/stage/articles";
import { useOpenOnClick } from "@/lib/stage/click";
import { sfx } from "@/lib/sound/sfx";
import {
  type Box,
  EASE,
  Flip,
  INSET_NONE,
  T,
  box,
  boxTransform,
  gsap,
  insetTo,
  place,
  prefersReducedMotion,
  stageBox,
  useGSAP,
} from "@/lib/stage/motion";


/** A backdrop sits under every art layer on the page, over the chrome on the stage. */
function raiseBackdrop(el: HTMLElement, staged: boolean) {
  gsap.set(el, staged ? { zIndex: 25 } : { clearProps: "zIndex" });
}

/**
 * An article's art, at document level. Sits over its slot in the newspaper
 * (absolute, scrolls with the page) or fixed to the stage. On the page a
 * single click opens it — not the end of a drag (the globe orbits there); on
 * the stage clicks belong to the art (see useOpenOnClick, and `open` in Stage
 * for clicks mid-flight).
 */
function Layer({
  id,
  layerRef,
  open,
  staged,
  ring,
  covered = false,
  onOpen,
  onHover,
  href,
  children,
}: {
  id: ArticleId;
  layerRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  /** Another article has landed over it: its art stops drawing until it's seen again. */
  covered?: boolean;
  /** Dressed on the stage — open, or still closing. Above the chrome; the rest sit beneath it. */
  staged: boolean;
  /**
   * Draw the hover ring around the layer itself (the globe, whose slot is the
   * whole box). Articles drawn by `Article` ring their entire section instead
   * and only need the hover mirrored onto it, since this layer takes the
   * pointer over the art.
   */
  ring: boolean;
  onOpen: () => void;
  /** Pointer over the art on the page (the stage's backdrop previews in the slot). */
  onHover?: (on: boolean) => void;
  /** The page of the link the layer covers: a ⌘ or middle click opens it in a new tab. */
  href?: string;
  children: ReactNode;
}) {
  const click = useOpenOnClick(open ? undefined : onOpen, href);
  const mirror = (on: boolean) => {
    const section = document.querySelector<HTMLElement>(`[data-article="${id}"]`);
    if (!section) return;
    if (on && !open) section.setAttribute("data-hover", "");
    else section.removeAttribute("data-hover");
  };
  return (
    <div
      ref={layerRef}
      data-layer={id}
      data-open={open}
      data-covered={covered}
      className={`group invisible absolute ${staged ? "z-30" : "z-10"} ${open ? "" : "cursor-pointer"}`}
      onPointerDownCapture={click.onPointerDownCapture}
      onClick={click.onClick}
      onAuxClick={click.onAuxClick}
      onPointerEnter={() => {
        mirror(true);
        onHover?.(true);
      }}
      onPointerLeave={() => {
        mirror(false);
        onHover?.(false);
      }}
    >
      {children}
      {ring && (
        /* Hover ring: a solid bone hairline that flickers on over the section's
           dashed rules. Bled 1px so it sits exactly on the rules around the
           slot (the masthead's above the globe); hidden on the stage, whose
           rules are elsewhere. */
        <div
          aria-hidden
          className="ring-flicker pointer-events-none absolute -inset-px border border-bone group-data-[open=true]:hidden"
        />
      )}
    </div>
  );
}

/** An article's box on the stage. */
const stageOf = (id: ArticleId) => stageBox(ARTICLES[id].aspect, ARTICLES[id].reads, ARTICLES[id].foot);

/**
 * Whether an article flies scaled (see `scales`): only between boxes of one shape, since a stretch would show. A
 * phone on its side gives a reading article a wider box than its tile; that one grows at its real size.
 */
const flyScaled = (id: ArticleId, slot: Box) => {
  if (!ARTICLES[id].scales || !slot.width || !slot.height) return false;
  const b = stageOf(id);
  return Math.abs(slot.width / slot.height / (b.width / b.height) - 1) < 0.03;
};

/**
 * The sweep (see `Article.sweep`): how long it takes and on what curve. Even in and out, so the margins are seen
 * sliding in rather than snapping, as the flight's own curve would have them; home a little quicker, as the flight is.
 */
const SWEEP_T = 0.85;
const SWEEP_EASE = "power3.inOut";
/** The stage's eight margins, as column and row around its box (1, 1). */
const CELLS = [
  [0, 0], [1, 0], [2, 0],
  [0, 1], [2, 1],
  [0, 2], [1, 2], [2, 2],
] as const;

/** The blocks of words in an open article and its bands, top to bottom: each comes in on its own. */
const BLOCKS = "h1, h2, h3, h4, p, dl, ol, ul, table, figcaption, nav, [data-typed]";
function blocksIn(roots: (Element | null)[]): HTMLElement[] {
  const all = roots.flatMap((r) => (r ? [...r.querySelectorAll<HTMLElement>(BLOCKS)] : []));
  const set = new Set(all);
  // Outermost only (a list, not each of its items), and only what's laid out.
  return all
    .filter((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
      return el.getClientRects().length > 0;
    })
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
    .map(({ el }) => el);
}

/**
 * The front page and its expandable articles.
 *
 * The URL is the state: `/` is the newspaper, an article's route is that
 * article filling the screen. Opening is a real router navigation; this
 * component lives in the (site) layout so nothing remounts and each canvas
 * lives once for the life of the page.
 *
 * Layers, bottom to top:
 *   <main>        the newspaper (z-0)
 *   <StageChrome> the fullscreen periphery (z-20), faded in over the page as the art flies
 *   art layers    (z-30) — over their slots, or the open one fixed to the stage
 */
export default function Stage() {
  const router = useRouter();
  const pathname = usePathname();
  const openId = articleForPath(pathname);

  /** The article that has come in to land — its own furniture and input come on then, as the flight settles. */
  const [landedId, setLandedId] = useState<ArticleId | null>(null);
  /**
   * The music player's tile is archived (Dec 12), so its board only exists once /player is visited: mounted all the
   * time it drew ~270 draw calls a frame, unseen, and fetched its mesh on every front-page load. Kept once made.
   */
  const [playerMade, setPlayerMade] = useState(openId === "player");
  if (openId === "player" && !playerMade) setPlayerMade(true);
  /**
   * The stage's side fields, made once the page is idle (or on the first open) and kept: they draw only while the
   * stage shows, and making them on a click cost the flight's first frames.
   */
  const [sides, setSides] = useState(openId !== null);
  useEffect(() => {
    if (sides) return;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 1500));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => setSides(true), { timeout: 4000 });
    return () => cancel(handle);
  }, [sides]);

  const mainRef = useRef<HTMLElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const sweepRef = useRef<HTMLDivElement>(null);
  /** The box again, over the globe (z-31): the words' copy slides out in it, over the globe as on the page. */
  const wordsBoxRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<Record<ArticleId, RefObject<HTMLDivElement | null>>>({
    globe: { current: null },
    watch: { current: null },
    player: { current: null },
    drone: { current: null },
    fractals: { current: null },
    attractors: { current: null },
    outbox: { current: null },
    camera: { current: null },
  }).current;
  const layerRefs = useRef<Record<ArticleId, RefObject<HTMLDivElement | null>>>({
    globe: { current: null },
    watch: { current: null },
    player: { current: null },
    drone: { current: null },
    fractals: { current: null },
    attractors: { current: null },
    outbox: { current: null },
    camera: { current: null },
  }).current;

  const openRef = useRef<ArticleId | null>(openId);
  /** The article the chrome is dressed for: the open one, or the last opened while closing. */
  const stagedRef = useRef<ArticleId>(openId ?? "globe");
  if (openId) stagedRef.current = openId;
  const staged = ARTICLES[stagedRef.current];

  const mounted = useRef(false);
  const openedFromHome = useRef(false);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  /** Each article's backdrop layer, if it has one, and which article's art is hovered. */
  const backdrops = useRef(new Map<ArticleId, HTMLDivElement>());
  const hoveredRef = useRef<ArticleId | null>(null);
  /** A still copy of a closing article's words, left on the stage to fade out with it (see keepWords). */
  const wordsRef = useRef<HTMLElement | null>(null);

  // --- Queries -----------------------------------------------------------

  const q = useCallback(() => {
    const chrome = chromeRef.current!;
    return {
      rules: {
        x0: chrome.querySelector<HTMLElement>('[data-rule="x0"]')!,
        x1: chrome.querySelector<HTMLElement>('[data-rule="x1"]')!,
        y0: chrome.querySelector<HTMLElement>('[data-rule="y0"]')!,
        y1: chrome.querySelector<HTMLElement>('[data-rule="y1"]')!,
      },
    };
  }, []);

  // --- The backdrop -----------------------------------------------------------
  //
  // An article with a `backdrop` has one ASCII field over the whole viewport,
  // seen through a window (a clip-path): the art's slot while it's hovered on
  // the page, growing to the viewport with the mask as the article opens, and
  // shrinking back on close. Only the window moves — the field stays put in the
  // viewport and never scales, so the hover preview *is* the stage's backdrop.
  // z-5 on the page (under every art layer), z-25 on the stage (over the chrome,
  // under the staged art).

  const windowOnSlot = useCallback(
    (id: ArticleId) => {
      const el = backdrops.current.get(id);
      const slot = slotRefs[id].current;
      if (!el || !slot) return;
      const b = box(slot.getBoundingClientRect());
      gsap.set(el, { clipPath: insetTo(b), ...spotFor(b) });
    },
    [slotRefs]
  );

  const hover = useCallback(
    (id: ArticleId, on: boolean) => {
      if (on) hoveredRef.current = id;
      else if (hoveredRef.current === id) hoveredRef.current = null;
      const el = backdrops.current.get(id);
      // Mid-flight the window belongs to the transition; close checks hoveredRef when it lands.
      if (!el || openRef.current || tlRef.current?.isActive()) return;
      if (on) {
        windowOnSlot(id);
        gsap.set(el, { "--backdrop": BACKDROP.preview });
      }
      // The hover ring's timing: 300ms, ease-out.
      gsap.to(el, { autoAlpha: on ? 1 : 0, duration: 0.3, ease: "power1.out", overwrite: "auto" });
    },
    [windowOnSlot]
  );

  useEffect(() => {
    const follow = () => {
      const open = openRef.current;
      if (!open) {
        if (hoveredRef.current) windowOnSlot(hoveredRef.current);
        return;
      }
      // Open: the spotlight stays on the art's stage box as the window resizes.
      const el = backdrops.current.get(open);
      if (el && !tlRef.current?.isActive()) gsap.set(el, spotFor(stageOf(open)));
    };
    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow);
      window.removeEventListener("resize", follow);
    };
  }, [windowOnSlot]);

  // --- Placement -----------------------------------------------------------

  /** Rules along a box's four edges, running the full viewport when `full`. */
  const placeRules = useCallback((rules: ReturnType<typeof q>["rules"], b: Box, full: boolean) => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const x = full ? { left: 0, width: W } : { left: b.left, width: b.width };
    const y = full ? { top: 0, height: H } : { top: b.top, height: b.height };
    Object.assign(rules.x0.style, { top: `${b.top}px`, left: `${x.left}px`, width: `${x.width}px`, height: "0px" });
    Object.assign(rules.x1.style, { top: `${b.top + b.height}px`, left: `${x.left}px`, width: `${x.width}px`, height: "0px" });
    Object.assign(rules.y0.style, { left: `${b.left}px`, top: `${y.top}px`, height: `${y.height}px`, width: "0px" });
    Object.assign(rules.y1.style, { left: `${b.left + b.width}px`, top: `${y.top}px`, height: `${y.height}px`, width: "0px" });
  }, []);

  /** An article's layer in its collapsed place, scrolling with the page. */
  const placeHome = useCallback((id: ArticleId) => {
    const layer = layerRefs[id].current;
    const slot = slotRefs[id].current;
    if (!layer || !slot) return;
    gsap.set(layer, { clearProps: "transform,zIndex" });
    place(layer, box(slot.getBoundingClientRect()), "doc");
  }, [layerRefs, slotRefs]);

  /** An article's layer, the rules and the chrome's bands in their expanded place. */
  const placeStage = useCallback(
    (id: ArticleId) => {
      const layer = layerRefs[id].current;
      const chrome = chromeRef.current;
      if (!layer || !chrome) return;
      const b = stageOf(id);
      gsap.set(layer, { clearProps: "zIndex,transform,transformOrigin" });
      place(layer, b, "fixed");
      placeRules(q().rules, b, true);
      chrome.style.setProperty("--sx", `${b.left}px`);
      chrome.style.setProperty("--sy", `${b.top}px`);
      chrome.style.setProperty("--sw", `${b.width}px`);
      chrome.style.setProperty("--sh", `${b.height}px`);
    },
    [layerRefs, q, placeRules]
  );

  const placeAll = useCallback(() => {
    for (const id of ARTICLE_IDS) {
      if (id === openRef.current) placeStage(id);
      else placeHome(id);
    }
  }, [placeHome, placeStage]);

  useLayoutEffect(() => {
    const replace = () => {
      if (tlRef.current?.isActive()) return; // leave a flight alone
      placeAll();
    };
    replace();
    const ro = new ResizeObserver(replace);
    for (const id of ARTICLE_IDS) if (slotRefs[id].current) ro.observe(slotRefs[id].current!);
    if (mainRef.current) ro.observe(mainRef.current);
    window.addEventListener("resize", replace);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", replace);
    };
  }, [placeAll, slotRefs]);

  // --- Words on the way out ----------------------------------------------

  const dropWords = useCallback(() => {
    wordsRef.current?.remove();
    wordsRef.current = null;
  }, []);

  /**
   * As an article closes, a still copy of its words stays on the stage and fades out with it, while the art flies
   * home: the article hides its own the moment it closes, and they used to vanish in one frame. Only the words show
   * (the blocks a way in brings in); the pictures go home with the layer. Gone once the close is done.
   */
  const keepWords = useCallback(() => {
    const id = openRef.current;
    const chrome = chromeRef.current;
    const layer = id ? layerRefs[id].current : null;
    dropWords();
    if (!layer || !chrome || prefersReducedMotion()) return;
    const keep = blocksIn([layer]);
    keep.forEach((el) => el.setAttribute("data-keep", ""));
    const copy = layer.cloneNode(true) as HTMLElement;
    keep.forEach((el) => el.removeAttribute("data-keep"));
    copy.querySelectorAll("canvas, video, img, svg, picture, iframe").forEach((el) => el.remove());
    copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    copy.querySelectorAll<HTMLElement>("[data-keep]").forEach((el) => (el.style.visibility = "visible"));
    // A copy would start its words' fade-in animations (`.story-in`) over again, from nothing: they stay as they are.
    copy.querySelectorAll<HTMLElement>("*").forEach((el) => (el.style.animation = "none"));
    copy.removeAttribute("data-layer");
    copy.inert = true;
    Object.assign(copy.style, { visibility: "hidden", pointerEvents: "none", zIndex: "1" });
    chrome.appendChild(copy);
    wordsRef.current = copy;
  }, [layerRefs, dropWords]);

  // --- The sweep -----------------------------------------------------------
  //
  // An article that opens by the sweep (the globe) doesn't fade the page out and the stage in. The tier it sits in on
  // the page (the letter and the globe) is a box, laid over the page, that becomes the stage's square; a still copy
  // of the letter slides out past the box's left edge as it closes in; and the stage's eight margins, the page's own
  // ground, slide in from their sides and corners over the rest of the page to meet it, their dashed edges and the
  // box's making the stage's rules. Once they meet, the real stage takes their place and its words come in. Closing
  // plays it back. `p` is how far along it is: 0 the page, 1 the stage.

  const sweepState = useRef({
    p: 0,
    from: { top: 0, left: 0, width: 0, height: 0 } as Box,
    at: { top: 0, left: 0, width: 0, height: 0 } as Box,
    letter: null as HTMLElement | null,
    off: [] as [number, number][],
  });

  /** Lay the sweep out at `p`. */
  const drawSweep = useCallback(() => {
    const el = sweepRef.current;
    if (!el) return;
    const s = sweepState.current;
    const b = stageOf("globe");
    const p = s.p;
    const mix = (a: number, z: number) => a + (z - a) * p;
    const left = mix(s.from.left, b.left);
    const top = mix(s.from.top, b.top);
    const at = {
      left: `${left}px`,
      top: `${top}px`,
      width: `${mix(s.from.width, b.width)}px`,
      height: `${mix(s.from.height, b.height)}px`,
    };
    Object.assign(el.querySelector<HTMLElement>("[data-sweep-box]")!.style, at);
    Object.assign(wordsBoxRef.current!.style, at);
    if (s.letter) {
      const x = s.at.left - left - p * s.from.width * 1.02;
      s.letter.style.transform = `translate(${x.toFixed(2)}px, ${(s.at.top - top).toFixed(2)}px)`;
    }
    el.querySelectorAll<HTMLElement>("[data-cell]").forEach((cell, k) => {
      const [dx, dy] = s.off[k] ?? [0, 0];
      cell.style.transform = `translate(${((1 - p) * dx).toFixed(2)}px, ${((1 - p) * dy).toFixed(2)}px)`;
    });
  }, []);

  /** Put the sweep over the page at `p`: the box from the tier as it is now, the margins, the letter's copy. */
  const startSweep = useCallback(
    (p: number) => {
      const el = sweepRef.current;
      const main = mainRef.current;
      if (!el || !main) return;
      const s = sweepState.current;
      const b = stageOf("globe");
      const lead = main.querySelector<HTMLElement>("[data-lead]");
      const letter = main.querySelector<HTMLElement>("[data-letter]");
      s.p = p;
      s.from = lead ? box(lead.getBoundingClientRect()) : b;
      // The margins, each in its place around the stage's box, and where it comes in from: off the screen past its
      // own side or corner.
      const xs = [0, b.left, b.left + b.width, window.innerWidth];
      const ys = [0, b.top, b.top + b.height, window.innerHeight];
      s.off = [];
      el.querySelectorAll<HTMLElement>("[data-cell]").forEach((cell, k) => {
        const [c, r] = CELLS[k];
        const w = xs[c + 1] - xs[c];
        const h = ys[r + 1] - ys[r];
        Object.assign(cell.style, { left: `${xs[c]}px`, top: `${ys[r]}px`, width: `${w}px`, height: `${h}px` });
        s.off.push([c === 0 ? -w : c === 2 ? w : 0, r === 0 ? -h : r === 2 ? h : 0]);
      });
      s.letter?.remove();
      s.letter = null;
      if (letter) {
        s.at = box(letter.getBoundingClientRect());
        const copy = letter.cloneNode(true) as HTMLElement;
        copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
        copy.removeAttribute("data-letter");
        copy.inert = true;
        // Out of the panel its container units would mean the viewport: it keeps the size it has, and its words
        // don't rise in again.
        copy.style.fontSize = getComputedStyle(letter).fontSize;
        copy.querySelectorAll<HTMLElement>("*").forEach((n) => (n.style.animation = "none"));
        Object.assign(copy.style, {
          position: "absolute",
          left: "0px",
          top: "0px",
          width: `${s.at.width}px`,
          height: `${s.at.height}px`,
          margin: "0",
        });
        wordsBoxRef.current!.appendChild(copy);
        s.letter = copy;
        letter.style.visibility = "hidden";
      }
      el.style.visibility = "visible";
      wordsBoxRef.current!.style.visibility = "visible";
      drawSweep();
    },
    [drawSweep]
  );

  /** Take the sweep off the page and give the page its letter back. */
  const endSweep = useCallback(() => {
    const s = sweepState.current;
    s.letter?.remove();
    s.letter = null;
    if (sweepRef.current) sweepRef.current.style.visibility = "hidden";
    if (wordsBoxRef.current) wordsBoxRef.current.style.visibility = "hidden";
    const letter = mainRef.current?.querySelector<HTMLElement>("[data-letter]");
    if (letter) letter.style.visibility = "";
  }, []);
  const sweeping = () => sweepRef.current?.style.visibility === "visible";

  // --- Timelines -----------------------------------------------------------

  /**
   * What a transition left on the page, the stage and the layers (`parts`), and on the words (`blocks`: they finish
   * after the stage does, so they're left as they are until the next change). Cleared before anything else is built.
   */
  const touched = useRef<{ parts: HTMLElement[]; blocks: HTMLElement[] }>({ parts: [], blocks: [] });
  const clearTouched = useCallback((parts = true, blocks = true) => {
    const t = touched.current;
    // Not visibility: the page and the stage keep theirs (set outright, not tweened).
    if (parts && t.parts.length) gsap.set(t.parts, { clearProps: "opacity,transform,transformOrigin" });
    if (blocks && t.blocks.length) gsap.set(t.blocks, { clearProps: "opacity,visibility,transform" });
    if (parts) t.parts = [];
    if (blocks) t.blocks = [];
  }, []);

  /** The words of an open article and its bands, found as they're laid out, in a block at a time. */
  const wordsIn = useCallback((roots: HTMLElement[], delay: number) => {
    const blocks = blocksIn(roots);
    touched.current.blocks = blocks;
    gsap.fromTo(
      blocks,
      { autoAlpha: 0, y: 8 },
      {
        autoAlpha: 1,
        y: 0,
        duration: T.words,
        ease: "power2.out",
        stagger: Math.min(0.04, 0.3 / Math.max(1, blocks.length)),
        delay,
      }
    );
  }, []);

  /** The sweep's open (see The sweep): the stage stays out of sight until the margins have met the box. */
  const buildSweepOpen = useCallback(
    (id: ArticleId) => {
      const main = mainRef.current!;
      const layer = layerRefs[id].current!;
      const chrome = chromeRef.current!;
      const slotBox = box(slotRefs[id].current!.getBoundingClientRect());
      const from = sweeping() ? sweepState.current.p : 0;
      chrome.style.visibility = "visible";
      placeStage(id);
      const b = stageOf(id);
      for (const el of backdrops.current.values()) gsap.set(el, { autoAlpha: 0 });
      touched.current.parts = [layer, chrome];
      gsap.set(chrome, { opacity: 0 });
      startSweep(from);
      const tl = gsap.timeline({
        paused: true,
        onComplete: () => {
          if (openRef.current !== id) return;
          main.style.visibility = "hidden";
          endSweep();
          clearTouched(true, false);
          wordsIn([layer, chrome], 0);
        },
      });
      tl.call(() => void (openRef.current === id && setLandedId(id)), undefined, 0);
      tl.fromTo(
        layer,
        boxTransform(slotBox, b),
        { x: 0, y: 0, scaleX: 1, scaleY: 1, duration: SWEEP_T, ease: SWEEP_EASE },
        0
      );
      tl.to(sweepState.current, { p: 1, duration: SWEEP_T, ease: SWEEP_EASE, onUpdate: drawSweep }, 0);
      return tl;
    },
    [layerRefs, slotRefs, placeStage, startSweep, endSweep, drawSweep, clearTouched, wordsIn]
  );

  /** The sweep's close: the margins and the box take the stage's place at once and play the open back. */
  const buildSweepClose = useCallback(
    (id: ArticleId) => {
      const layer = layerRefs[id].current!;
      const chrome = chromeRef.current!;
      const slotBox = box(slotRefs[id].current!.getBoundingClientRect());
      const b = stageOf(id);
      const from = sweeping() ? sweepState.current.p : 1;
      placeHome(id);
      touched.current.parts = [layer, chrome];
      gsap.set(chrome, { opacity: 0 });
      startSweep(from);
      const backdrop = backdrops.current.get(id);
      const tl = gsap.timeline({
        onComplete: () => {
          if (openRef.current) return;
          chrome.style.visibility = "hidden";
          endSweep();
          dropWords();
          clearTouched();
          placeAll();
          // Still pointed at, its backdrop goes back to previewing in the slot.
          if (backdrop && hoveredRef.current === id) {
            windowOnSlot(id);
            gsap.set(backdrop, { autoAlpha: 1, "--backdrop": BACKDROP.preview });
          }
        },
      });
      const t = SWEEP_T / T.closeSpeed;
      tl.fromTo(layer, boxTransform(b, slotBox), { x: 0, y: 0, scaleX: 1, scaleY: 1, duration: t, ease: SWEEP_EASE }, 0);
      tl.to(sweepState.current, { p: 0, duration: t, ease: SWEEP_EASE, onUpdate: drawSweep }, 0);
      return tl;
    },
    [layerRefs, slotRefs, placeHome, placeAll, startSweep, endSweep, drawSweep, clearTouched, dropWords, windowOnSlot]
  );

  /**
   * The open, built from wherever the article is. Paused; the caller plays it. Only the art travels, from its slot
   * to its stage box (the owner's pick of four calmer drafts, Dec 7: "hero"). The page fades away under it as the
   * stage fades in, and the article's words come in a block at a time, rising a few px, as the art settles. The
   * article has landed from the start, so its words are laid out where they'll stay and only wait for their turn.
   */
  const buildOpen = useCallback(
    (id: ArticleId) => {
      const main = mainRef.current!;
      const layer = layerRefs[id].current!;
      const chrome = chromeRef.current!;
      const slot = slotRefs[id].current!;
      const slotBox = box(slot.getBoundingClientRect());
      const state = flyScaled(id, slotBox) ? null : Flip.getState(layer);
      chrome.style.visibility = "visible";
      placeStage(id);
      const b = stageOf(id);
      const backdrop = backdrops.current.get(id);
      for (const [other, el] of backdrops.current) if (other !== id) gsap.set(el, { autoAlpha: 0 });
      if (backdrop) {
        raiseBackdrop(backdrop, true);
        gsap.set(backdrop, { clipPath: INSET_NONE, autoAlpha: 1, "--backdrop": BACKDROP.opacity, ...spotFor(b) });
      }
      const ground = backdrop ? [chrome, backdrop] : [chrome];
      touched.current.parts = [main, layer, ...ground];

      const tl = gsap.timeline({
        paused: true,
        defaults: { ease: EASE.travel },
        onComplete: () => {
          if (openRef.current !== id) return;
          main.style.visibility = "hidden";
          clearTouched(true, false);
        },
      });
      tl.call(() => void (openRef.current === id && setLandedId(id)), undefined, 0);
      // The words, found once the stage is placed and held back before React shows them.
      tl.call(() => wordsIn([layer, chrome], T.wordsAt), undefined, 0.001);
      tl.to(main, { opacity: 0, duration: T.fade, ease: "power1.out" }, 0);
      tl.fromTo(ground, { opacity: 0 }, { opacity: 1, duration: T.fade, ease: "power1.inOut" }, 0);
      if (state) tl.add(Flip.from(state, { duration: T.fly, ease: EASE.travel }), 0);
      else tl.fromTo(layer, boxTransform(slotBox, b), { x: 0, y: 0, scaleX: 1, scaleY: 1, duration: T.fly }, 0);
      return tl;
    },
    [layerRefs, slotRefs, placeStage, clearTouched, wordsIn]
  );

  /** The close, from the stage back home: the art flies back to its slot as the page fades in over the stage. */
  const buildClose = useCallback(
    (id: ArticleId) => {
      const main = mainRef.current!;
      const layer = layerRefs[id].current!;
      const chrome = chromeRef.current!;
      const slot = slotRefs[id].current!;
      const slotBox = box(slot.getBoundingClientRect());
      const b = stageOf(id);
      // Scaled art goes home at its page size at once and is drawn up to the stage's from there: a little soft
      // while it moves fast, and sharp at rest (drawn down, a canvas's hairlines fade).
      const state = flyScaled(id, slotBox) ? null : Flip.getState(layer);
      placeHome(id);
      const backdrop = backdrops.current.get(id);
      const ground = backdrop ? [chrome, backdrop] : [chrome];
      touched.current.parts = [main, layer, ...ground];

      const tl = gsap.timeline({
        defaults: { ease: EASE.travel },
        onComplete: () => {
          if (openRef.current) return;
          chrome.style.visibility = "hidden";
          dropWords();
          clearTouched();
          placeAll();
          if (backdrop) {
            raiseBackdrop(backdrop, false);
            // Still pointed at, it goes back to previewing in the slot.
            if (hoveredRef.current === id) {
              windowOnSlot(id);
              gsap.set(backdrop, { autoAlpha: 1, "--backdrop": BACKDROP.preview });
            } else gsap.set(backdrop, { autoAlpha: 0 });
          }
        },
      });
      const fly = T.fly / T.closeSpeed;
      if (state) tl.add(Flip.from(state, { duration: fly, ease: EASE.travel }), 0);
      else tl.fromTo(layer, boxTransform(b, slotBox), { x: 0, y: 0, scaleX: 1, scaleY: 1, duration: fly }, 0);
      tl.to(ground, { opacity: 0, duration: T.fade * 0.9, ease: "power1.inOut" }, 0);
      tl.fromTo(main, { opacity: 0 }, { opacity: 1, duration: T.fade, ease: "power1.out" }, 0.06);
      return tl;
    },
    [layerRefs, slotRefs, placeHome, placeAll, clearTouched, windowOnSlot, dropWords]
  );

  // --- Navigation ----------------------------------------------------------

  useEffect(() => {
    for (const id of ARTICLE_IDS) router.prefetch(ARTICLES[id].route);
    router.prefetch("/");
  }, [router]);

  const open = useCallback(
    (id: ArticleId) => {
      // A click on the art as it flies home would turn it around mid-flight.
      if (tlRef.current?.isActive()) return;
      openedFromHome.current = true;
      document.querySelector(`[data-article="${id}"]`)?.removeAttribute("data-hover");
      router.push(ARTICLES[id].route);
    },
    [router]
  );

  const close = useCallback(() => {
    keepWords();
    if (openedFromHome.current) router.back();
    else router.push("/");
    openedFromHome.current = false;
  }, [router, keepWords]);

  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, close]);

  // --- The route transition --------------------------------------------------

  useGSAP(
    () => {
      const prev = openRef.current;
      openRef.current = openId;
      const main = mainRef.current;
      const chrome = chromeRef.current;
      if (!main || !chrome) return;

      const html = document.documentElement;
      tlRef.current?.kill();
      clearTouched();
      // The words left by a close only stay for that close.
      if (openId || !prev) dropWords();
      // First paint, reduced motion, or a jump straight from one article to
      // another (browser history): no flight, just the right placements.
      const instant = !mounted.current || prefersReducedMotion() || (prev && openId && prev !== openId);
      mounted.current = true;

      if (openId) {
        html.style.overflow = "hidden";
        main.inert = true;
        chrome.style.visibility = "visible";
        setSides(true);

        if (instant) {
          endSweep();
          placeAll();
          for (const [id, el] of backdrops.current) {
            raiseBackdrop(el, id === openId);
            gsap.set(
              el,
              id === openId && !ARTICLES[id].sweep
                ? {
                    clipPath: INSET_NONE,
                    autoAlpha: 1,
                    "--backdrop": BACKDROP.opacity,
                    ...spotFor(stageOf(id)),
                  }
                : { autoAlpha: 0 }
            );
          }
          main.style.visibility = "hidden";
          setLandedId(openId);
          return;
        }
        if (ARTICLES[openId].sweep) {
          tlRef.current = buildSweepOpen(openId).play();
          sfx.sweep(true, SWEEP_T);
        } else {
          endSweep();
          tlRef.current = buildOpen(openId).play();
          sfx.sweep(true, T.fly);
        }
      } else {
        setLandedId(null);
        html.style.overflow = "";
        main.inert = false;
        main.style.visibility = "";

        if (instant || !prev) {
          endSweep();
          placeAll();
          for (const el of backdrops.current.values()) {
            raiseBackdrop(el, false);
            gsap.set(el, { autoAlpha: 0 });
          }
          chrome.style.visibility = "hidden";
          return;
        }
        if (ARTICLES[prev].sweep) {
          tlRef.current = buildSweepClose(prev);
          sfx.sweep(false, SWEEP_T / T.closeSpeed);
        } else {
          endSweep();
          tlRef.current = buildClose(prev);
          sfx.sweep(false, T.fly / T.closeSpeed);
        }
      }
    },
    { dependencies: [openId], scope: rootRef }
  );

  return (
    <div ref={rootRef} className="contents">
      <SoundBoard />
      <LiveIcon />
      <Newspaper mainRef={mainRef} slotRefs={slotRefs} onOpen={open} />
      <StageChrome chromeRef={chromeRef} article={staged} live={sides} onClose={close} />
      {/* The sweep (see The sweep): the stage's margins and the box, over the page while the globe opens or closes.
          Each margin draws its dashed edges that run on past the box; the box draws its own. */}
      <div ref={sweepRef} aria-hidden className="pointer-events-none invisible fixed inset-0 z-[25]">
        {CELLS.map(([c, r]) => (
          <div
            key={`${c},${r}`}
            data-cell
            className="absolute border-dashed border-rule bg-ink will-change-transform"
            style={{
              borderRightWidth: c === 0 && r !== 1 ? 1 : 0,
              borderLeftWidth: c === 2 && r !== 1 ? 1 : 0,
              borderBottomWidth: r === 0 && c !== 1 ? 1 : 0,
              borderTopWidth: r === 2 && c !== 1 ? 1 : 0,
            }}
          />
        ))}
        <div data-sweep-box className="absolute overflow-hidden border border-dashed border-rule bg-ink" />
      </div>
      <div
        ref={wordsBoxRef}
        aria-hidden
        className="pointer-events-none invisible fixed z-[31] overflow-hidden border border-transparent"
      />
      {ARTICLE_IDS.map((id) => {
        const field = ARTICLES[id].backdrop;
        if (!field) return null;
        return (
          <div
            key={id}
            ref={(el) => {
              if (el) backdrops.current.set(id, el);
              else backdrops.current.delete(id);
            }}
            data-backdrop={id}
            aria-hidden
            className="pointer-events-none invisible fixed inset-0 z-[5] opacity-0"
          >
            <Backdrop field={field} />
          </div>
        );
      })}

      <Layer
        id="globe"
        layerRef={layerRefs.globe}
        open={openId === "globe"}
        staged={staged.id === "globe"}
        ring={false}
        covered={landedId !== null && landedId !== "globe"}
        onOpen={() => open("globe")}
        href={ARTICLES.globe.route}
      >
        <GlobeCanvas />
      </Layer>
      <Layer
        id="watch"
        layerRef={layerRefs.watch}
        open={openId === "watch"}
        staged={staged.id === "watch"}
        covered={landedId !== null && landedId !== "watch"}
        ring={false}
        onOpen={() => open("watch")}
        onHover={(on) => hover("watch", on)}
      >
        {/* The watch's board, part by part — a turntable on the page, a
            teardown in chapters on the stage (src/lib/watch). */}
        <TeardownArticle id="watch" device={WATCH} open={openId === "watch"} landed={landedId === "watch"} />
      </Layer>
      {playerMade && (
        <Layer
          id="player"
          layerRef={layerRefs.player}
          open={openId === "player"}
          staged={staged.id === "player"}
          covered={landedId !== null && landedId !== "player"}
          ring={false}
          onOpen={() => open("player")}
          onHover={(on) => hover("player", on)}
        >
          {/* The music player's board, the same way (src/lib/player). */}
          <TeardownArticle id="player" device={PLAYER} open={openId === "player"} landed={landedId === "player"} />
        </Layer>
      )}
      <Layer
        id="drone"
        layerRef={layerRefs.drone}
        open={openId === "drone"}
        staged={staged.id === "drone"}
        covered={landedId !== null && landedId !== "drone"}
        ring={false}
        onOpen={() => open("drone")}
        onHover={(on) => hover("drone", on)}
      >
        {/* BYM's classroom drone, the same way, from a model of its frame and parts (src/lib/drone). */}
        <TeardownArticle id="drone" device={DRONE} open={openId === "drone"} landed={landedId === "drone"} />
      </Layer>
      <Layer
        id="fractals"
        layerRef={layerRefs.fractals}
        open={openId === "fractals"}
        staged={staged.id === "fractals"}
        covered={landedId !== null && landedId !== "fractals"}
        ring={false}
        onOpen={() => open("fractals")}
        onHover={(on) => hover("fractals", on)}
      >
        {/* Avi's fractal work — ASCII on the page, a walkthrough of live
            ports of his code on the stage (src/lib/fractals). */}
        <FractalArticle id="fractals" collection={FRACTALS} open={openId === "fractals"} landed={landedId === "fractals"} />
      </Layer>
      <Layer
        id="attractors"
        layerRef={layerRefs.attractors}
        open={openId === "attractors"}
        staged={staged.id === "attractors"}
        covered={landedId !== null && landedId !== "attractors"}
        ring={false}
        onOpen={() => open("attractors")}
        onHover={(on) => hover("attractors", on)}
      >
        {/* His chaotic systems, the same way: the Lorenz orbit in ASCII on the page. */}
        <FractalArticle
          id="attractors"
          collection={ATTRACTORS}
          open={openId === "attractors"}
          landed={landedId === "attractors"}
        />
      </Layer>
      <Layer
        id="outbox"
        layerRef={layerRefs.outbox}
        open={openId === "outbox"}
        staged={staged.id === "outbox"}
        covered={landedId !== null && landedId !== "outbox"}
        ring={false}
        onOpen={() => open("outbox")}
        onHover={(on) => hover("outbox", on)}
      >
        {/* Agent Outbox: one picture of the gate it keeps, and a short column of words. */}
        <OutboxArticle open={openId === "outbox"} />
      </Layer>
      <Layer
        id="camera"
        layerRef={layerRefs.camera}
        open={openId === "camera"}
        staged={staged.id === "camera"}
        covered={landedId !== null && landedId !== "camera"}
        ring={false}
        onOpen={() => open("camera")}
        onHover={(on) => hover("camera", on)}
      >
        {/* The Retro CCD Camera: the clip on the page, seven chapters of photos and drawings on the stage. */}
        <CameraArticle open={openId === "camera"} landed={landedId === "camera"} />
      </Layer>
    </div>
  );
}
