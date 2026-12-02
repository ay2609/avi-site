"use client";

import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useRouter } from "next/navigation";

import { Capture, Composite, Power } from "@/components/camera/Drawings";
import Marks, { type MarkItem, MARK, MARK_SMALL, standOff, TILE } from "@/components/camera/Marks";
import EndMark from "@/components/EndMark";
import { advance, DATA, WAY } from "@/components/furniture";
import { CHAPTERS, CLIP, NEXT, PHOTO } from "@/lib/camera/chapters";
import { sfx } from "@/lib/sound/sfx";
import { ARTICLES } from "@/lib/stage/articles";
import { gsap, prefersReducedMotion, SplitText } from "@/lib/stage/motion";

/** Box width below which the words go under the box instead of beside the figure (as the walkthroughs). */
const COMPACT_BELOW = 560;
const TICKS_BELOW = 800;
/** Finger travel that counts as a swipe to the next chapter, px. */
const SWIPE = 40;
/** Wheel travel that counts as one step, and the pause after one, ms. */
const WHEEL_STEP = 40;
const WHEEL_COOL = 650;
/** Air around a figure on the stage, and the strip kept clear for the chapter index, px. */
const PAD = 16;
const INDEX_GUTTER = 112;
const INDEX_ROW = 22;
const LAST = CHAPTERS.length - 1;

const pad = (n: number) => String(n).padStart(2, "0");

const reducedQuery = "(prefers-reduced-motion: reduce)";
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const q = window.matchMedia(reducedQuery);
      q.addEventListener("change", cb);
      return () => q.removeEventListener("change", cb);
    },
    () => window.matchMedia(reducedQuery).matches,
    () => false
  );
}

/** An element's size, kept current. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** The biggest w × h of this ratio (w / h) that fits in a box, centred: the whole picture, never cropped. */
function fit(ratio: number, W: number, H: number) {
  const w = Math.max(0, Math.min(W, H * ratio));
  const h = w / ratio;
  return { w, h, x: (W - w) / 2, y: (H - h) / 2 };
}

function headlineSize(text: string): CSSProperties {
  return { "--compact": `min(2.25rem, ${(92 / advance(text)).toFixed(2)}cqw)` } as CSSProperties;
}

/** The micro sign would capitalise to a Greek Mu in the mono labels, so it stays as it is. */
function units(text: string): ReactNode {
  return text.split(/(\u00B5s)/).map((part, i) => (i % 2 ? <span key={i} className="normal-case">{part}</span> : part));
}

/** A story that ends here: the end mark stays on the line with the last word. */
function Closed({ text }: { text: string }) {
  const cut = text.lastIndexOf(" ") + 1;
  return (
    <>
      {text.slice(0, cut)}
      <span className="whitespace-nowrap">
        {text.slice(cut)}
        <EndMark className="ml-[0.45em]" />
      </span>
    </>
  );
}

/** The clip: muted, looping, silent. With reduced motion there is no video at all, and the photo stands in. */
function Clip({ w, h }: { w: number; h: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = true;
    el.play().catch(() => {});
  }, []);
  return (
    <video
      ref={ref}
      muted
      loop
      autoPlay
      playsInline
      preload="auto"
      poster={CLIP.poster}
      aria-label="A short clip of the camera in use, with its picture on the little screen"
      width={720}
      height={1280}
      className="block border border-rule object-contain"
      style={{ width: w, height: h }}
    >
      <source src={CLIP.src} type="video/mp4" />
    </video>
  );
}

/** A photograph, whole, in colour, exactly as shot. */
function Photo({ photo, w, h }: { photo: { src: string; alt: string }; w: number; h: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a static export: no image optimiser
    <img
      src={photo.src}
      alt={photo.alt}
      width={1200}
      height={1600}
      decoding="async"
      className="block border border-rule object-contain"
      style={{ width: w, height: h }}
    />
  );
}

/**
 * The Retro CCD Camera as an article: on the page the clip; opened, seven chapters, each a short story beside its
 * figure (the clip, photos, three drawings), set like the walkthroughs (src/components/TeardownArticle.tsx) but with
 * no 3D board: the figure is a photo, a video or an SVG drawn in the box's pixels. Words come straight on, the
 * headline types in on a change of chapter, and nothing but the art shows while the box is in flight.
 */
export default function CameraArticle({ open, landed }: { open: boolean; landed: boolean }) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const overlayRef = useRef<HTMLDivElement>(null);
  const storyRef = useRef<HTMLElement>(null);
  const reachRef = useRef<SVGPathElement>(null);
  const [boxRef, box] = useSize();
  const [areaRef, area] = useSize();
  const compact = box.w > 0 && box.w < COMPACT_BELOW;
  /** Too narrow to keep a strip for the index beside the figure: the chapters go in the column as ticks. */
  const ticks = box.w > 0 && box.w < TICKS_BELOW;

  const [ch, setCh] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setCh(0);
  }
  const chapter = open ? ch : 0;
  const c = CHAPTERS[chapter];
  const visible = open && landed;
  const [pointing, setPointing] = useState<{ chapter: number; ref: string } | null>(null);
  const pointed = pointing?.chapter === chapter ? pointing.ref : null;
  const point = useCallback(
    (ref: string, on: boolean) => setPointing((was) => (on ? { chapter, ref } : was?.ref === ref ? null : was)),
    [chapter]
  );

  const stateRef = useRef({ chapter, landed });
  useLayoutEffect(() => {
    stateRef.current = { chapter, landed };
  }, [chapter, landed]);
  const move = useCallback(
    (to: number) => {
      const next = Math.min(LAST, Math.max(0, to));
      if (next === stateRef.current.chapter) return;
      setCh(next);
      if (stateRef.current.landed) sfx.detent();
    },
    []
  );

  // --- Input while on stage: one scroll, swipe or arrow is one chapter ----------------------------------------------

  useEffect(() => {
    if (!visible) return;
    /** The words are taller than their room (a small screen): a scroll over them scrolls them. */
    const overWords = (e: Event) => {
      const story = storyRef.current;
      return !!story && story.scrollHeight > story.clientHeight + 2 && story.contains(e.target as Node);
    };
    /** Something with its own keys or drag: the slider, the picture's line. */
    const own = (t: EventTarget | null) =>
      t instanceof Element && !!t.closest("input, textarea, [role='slider'], [data-nogesture]");
    let acc = 0;
    let cool = 0;
    const onWheel = (e: WheelEvent) => {
      if (overWords(e)) return;
      e.preventDefault();
      const now = performance.now();
      if (now < cool) return;
      const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? window.innerHeight : 1;
      acc += (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * scale;
      if (Math.abs(acc) >= WHEEL_STEP) {
        move(stateRef.current.chapter + Math.sign(acc));
        acc = 0;
        cool = now + WHEEL_COOL;
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (own(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      const at = stateRef.current.chapter;
      if (["ArrowDown", "ArrowRight", "PageDown", " "].includes(k)) move(at + 1);
      else if (["ArrowUp", "ArrowLeft", "PageUp"].includes(k)) move(at - 1);
      else if (k === "Home") move(0);
      else if (k === "End") move(LAST);
      else if (/^[0-9]$/.test(k)) move(Number(k));
      else return;
      e.preventDefault();
    };
    let touchY: number | null = null;
    let swiped = false;
    const onTouchStart = (e: TouchEvent) => {
      touchY = overWords(e) || own(e.target) ? null : (e.touches[0]?.clientY ?? null);
      swiped = false;
    };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      if (touchY === null || y === undefined) return;
      e.preventDefault();
      if (!swiped && Math.abs(touchY - y) > SWIPE) {
        move(stateRef.current.chapter + Math.sign(touchY - y));
        swiped = true;
      }
    };
    const onTouchEnd = () => {
      touchY = null;
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [visible, move]);

  // --- The headline types in on a change of chapter (on landing it has already flown there) ---------------------------

  const wasVisible = useRef(false);
  useLayoutEffect(() => {
    const landing = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (!visible || landing) return;
    const el = overlayRef.current?.querySelector<HTMLElement>("[data-typed]");
    if (!el) return;
    const split = SplitText.create(el, { type: "words,chars" });
    if (prefersReducedMotion() || !split.chars.length) return () => split.revert();
    const tween = gsap.fromTo(split.chars, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.01, stagger: { each: 0.4 / split.chars.length } });
    return () => {
      tween.kill();
      split.revert();
    };
  }, [visible, chapter]);

  // --- The figure's box -----------------------------------------------------------------------------------------------

  const stage = open && !ticks;
  const pad_ = open ? PAD : 0;
  const gutter = stage ? INDEX_GUTTER : 0;
  const W = Math.max(0, area.w - 2 * pad_ - gutter);
  const H = Math.max(0, area.h - 2 * pad_);
  const figure = c.figure;
  const size = compact ? MARK_SMALL : MARK;

  // The leader from a pointed line of the key across to its number (desktop only).
  useLayoutEffect(() => {
    const path = reachRef.current;
    const overlay = overlayRef.current;
    if (!path || !overlay) return;
    const row = pointed && !compact ? storyRef.current?.querySelector(`[data-row="${pointed}"]`) : null;
    const mark = pointed ? boxRef.current?.querySelector(`[data-mark="${pointed}"]`) : null;
    if (!row || !mark) {
      path.setAttribute("d", "");
      return;
    }
    const o = overlay.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const t = mark.getBoundingClientRect();
    const colRight = storyRef.current!.getBoundingClientRect().right - o.left;
    path.setAttribute("d", `M${colRight},${r.top + r.height / 2 - o.top} H${t.left + t.width / 2 - o.left} V${t.top + t.height / 2 - o.top}`);
  }, [pointed, compact, chapter, area.w, area.h, boxRef]);

  const onPhoto = (k: keyof typeof PHOTO, marks?: MarkItem[]): ReactNode => {
    const f = fit(3 / 4, W, H);
    return (
      <div className="absolute" style={{ left: pad_ + f.x, top: pad_ + f.y, width: f.w, height: f.h }}>
        <Photo photo={PHOTO[k]} w={f.w} h={f.h} />
        {marks && <Marks items={marks} pointed={pointed} point={point} size={size} halo />}
      </div>
    );
  };

  const buildMarks = (): MarkItem[] => {
    const f = fit(3 / 4, W, H);
    const reach = compact ? 22 : 30;
    return (c.callouts ?? []).map((o, i) => {
      const ax = o.at![0] * f.w;
      const ay = o.at![1] * f.h;
      const [tx, ty] = standOff(ax, ay, o.way ?? [1, 0], reach, f.w, f.h, size);
      return { ref: o.ref, n: i + 1, ax, ay, tx, ty };
    });
  };

  let art: ReactNode = null;
  const showMedia = !open || figure === "clip";
  if (showMedia) {
    if (reduced) art = onPhoto("build");
    else {
      const f = fit(CLIP.ratio, W, H);
      art = (
        <div className="absolute" style={{ left: pad_ + f.x, top: pad_ + f.y, width: f.w, height: f.h }}>
          <Clip w={f.w} h={f.h} />
        </div>
      );
    }
  } else if (figure === "photo") {
    art = chapter === 1 ? onPhoto("build", buildMarks()) : onPhoto("bare");
  } else if (figure === "pair") {
    const f = fit(1.5, W, H);
    art = (
      <div className="absolute grid grid-cols-2 gap-2" style={{ left: pad_ + f.x, top: pad_ + f.y, width: f.w, height: f.h }}>
        {(["frame1", "frame2"] as const).map((k) => {
          const g = fit(3 / 4, (f.w - 8) / 2, f.h);
          return (
            <div key={k} className="flex items-center justify-center">
              <Photo photo={PHOTO[k]} w={g.w} h={g.h} />
            </div>
          );
        })}
      </div>
    );
  } else {
    const props = { W, H, compact, pointed, point };
    art = (
      <div className="absolute" style={{ left: pad_, top: pad_, width: W, height: H }}>
        {figure === "composite" && <Composite {...props} />}
        {figure === "capture" && <Capture {...props} />}
        {figure === "power" && <Power {...props} />}
      </div>
    );
  }

  const nameOf = (k: number) => CHAPTERS[k].index ?? CHAPTERS[k].headline;

  return (
    <div ref={boxRef} className="fit relative h-full w-full bg-ink" style={{ overflow: open ? "visible" : "hidden" }}>
      {/* The figure: the whole box on the page; beside the words once open (under them on a phone). */}
      <div
        ref={areaRef}
        className={`absolute inset-y-0 right-0 overflow-hidden transition-[left] duration-500 ease-out ${
          open ? "left-0 @min-[560px]:left-[clamp(18rem,33cqw,24rem)]" : "left-0"
        }`}
      >
        {/* Keyed by chapter, so a figure arrives with its chapter and the marks step on again. */}
        <div key={chapter} className="absolute inset-0">
          {art}
        </div>
      </div>

      <div
        ref={overlayRef}
        aria-hidden={!visible}
        className="pointer-events-none absolute inset-0"
        style={{ visibility: visible ? "visible" : "hidden", overflow: open ? "visible" : "hidden" }}
      >
        <article
          ref={storyRef}
          data-story
          className="pointer-events-auto absolute bottom-0 left-px top-px flex w-[clamp(18rem,33cqw,24rem)] flex-col overflow-y-auto border-r border-dashed border-rule bg-ink px-4 pt-4 @max-[559px]:inset-y-auto @max-[559px]:left-0 @max-[559px]:top-full @max-[559px]:h-[calc(100dvh-44px-75cqw)] @max-[559px]:w-full @max-[559px]:border-r-0 @max-[559px]:pt-2"
        >
          {ticks && (
            <ol className="mb-1 flex shrink-0 gap-1">
              {CHAPTERS.map((x, k) => (
                <li key={x.id} className="flex-1">
                  <button
                    type="button"
                    aria-label={`Chapter ${k + 1}: ${nameOf(k)}`}
                    aria-current={k === chapter ? "step" : undefined}
                    tabIndex={visible ? 0 : -1}
                    onClick={() => move(k)}
                    className="flex h-7 w-full cursor-pointer items-center"
                  >
                    <span className={`block w-full ${k <= chapter ? "h-[2px] bg-bone" : "h-px bg-rule"}`} />
                  </button>
                </li>
              ))}
            </ol>
          )}

          <div key={c.id} className="contents">
            <h3
              data-typed
              data-stage-headline="camera"
              className="font-serif-ui shrink-0 uppercase leading-[0.86] tracking-[-0.02em] text-bone [font-size:clamp(2.25rem,7cqw,4.5rem)] [text-wrap:balance] @max-[559px]:whitespace-nowrap @max-[559px]:[font-size:var(--compact)]"
              style={headlineSize(c.headline)}
            >
              {c.headline}
            </h3>
            <p
              aria-live="polite"
              className="story-in font-text-ui mt-3 shrink-0 text-[clamp(1.0625rem,1.85cqw,1.25rem)] leading-[1.4] text-bone @max-[559px]:text-[1.0625rem]"
            >
              {chapter === LAST ? <Closed text={c.story} /> : c.story}
            </p>
          </div>

          {c.callouts && (
            <ol key={`key-${c.id}`} className="story-in mt-5 shrink-0 border-b border-dashed border-rule">
              {c.callouts.map((o, k) => (
                <li key={o.ref} className="border-t border-dashed border-rule">
                  <button
                    type="button"
                    data-row={o.ref}
                    tabIndex={visible ? 0 : -1}
                    onPointerEnter={(e) => e.pointerType === "mouse" && point(o.ref, true)}
                    onPointerLeave={(e) => e.pointerType === "mouse" && point(o.ref, false)}
                    onFocus={() => point(o.ref, true)}
                    onBlur={() => point(o.ref, false)}
                    className="flex min-h-8 w-full cursor-default items-center gap-2.5 py-1 text-left outline-none"
                  >
                    <span
                      aria-hidden
                      className={`${TILE} h-4 w-4 ${pointed && pointed !== o.ref ? "border border-rule text-dim" : "bg-bone text-ink"}`}
                    >
                      {k + 1}
                    </span>
                    <span className={`font-text-ui text-[1rem] leading-tight transition-colors ${pointed && pointed !== o.ref ? "text-dim" : "text-bone"}`}>
                      {o.name}
                    </span>
                    {o.part && <span className={`${DATA} ml-auto whitespace-nowrap pl-2 text-right text-dim`}>{units(o.part)}</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}

          {c.facts && (
            <dl key={`facts-${c.id}`} className="story-in mt-5 shrink-0 border-b border-dashed border-rule">
              {c.facts.map((f) => (
                <div key={f.name} className="flex min-h-8 items-center gap-2.5 border-t border-dashed border-rule py-1">
                  <dt className="font-text-ui text-[1rem] leading-tight text-bone">{f.name}</dt>
                  <dd className={`${DATA} m-0 ml-auto whitespace-nowrap pl-2 text-right text-dim`}>{units(f.value)}</dd>
                </div>
              ))}
            </dl>
          )}

          <div className="sticky bottom-0 mt-auto flex shrink-0 items-center justify-between gap-4 bg-ink pb-4 pt-5 @max-[559px]:pb-5">
            {chapter > 0 ? (
              <button type="button" tabIndex={visible ? 0 : -1} onClick={() => move(chapter - 1)} className={`${WAY} text-dim hover:text-bone`}>
                ← {nameOf(chapter - 1)}
              </button>
            ) : (
              <span />
            )}
            {chapter < LAST ? (
              <button type="button" tabIndex={visible ? 0 : -1} onClick={() => move(chapter + 1)} className={`${WAY} text-bone hover:text-dim`}>
                <span className="border-b border-dashed border-dim pb-px">Next — {nameOf(chapter + 1)}</span> →
              </button>
            ) : (
              <button
                type="button"
                tabIndex={visible ? 0 : -1}
                onClick={() => router.replace(ARTICLES[NEXT.id].route)}
                className={`${WAY} text-bone hover:text-dim`}
              >
                <span className="border-b border-dashed border-dim pb-px">{NEXT.name}</span> →
              </button>
            )}
          </div>
        </article>

        {/* The chapters, top right of the figure, as in the walkthroughs. */}
        <nav aria-label="Chapters" className="absolute right-4 top-4" hidden={ticks}>
          <div className="relative pl-4">
            <div aria-hidden className="absolute left-0 top-[2px] h-3 w-px bg-bone transition-transform duration-300" style={{ transform: `translateY(${chapter * INDEX_ROW}px)` }} />
            <ol className={`${DATA} text-dim`}>
              {CHAPTERS.map((x, k) => (
                <li key={x.id} style={{ height: INDEX_ROW }}>
                  <button
                    type="button"
                    tabIndex={visible ? 0 : -1}
                    onClick={() => move(k)}
                    aria-current={k === chapter ? "step" : undefined}
                    className={`pointer-events-auto cursor-pointer uppercase transition-colors ${k === chapter ? "text-bone" : "hover:text-bone"}`}
                  >
                    {pad(k)} {nameOf(k)}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </nav>

        <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          <path ref={reachRef} fill="none" stroke="var(--bone)" strokeWidth={1} />
        </svg>
      </div>
    </div>
  );
}
