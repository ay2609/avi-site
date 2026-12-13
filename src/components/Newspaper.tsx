"use client";

import type { ReactNode, Ref } from "react";

import IsoField from "@/lib/iso/IsoField";
import Clock from "@/components/Clock";
import EndMark from "@/components/EndMark";
import SoundToggle from "@/components/SoundToggle";
import ThemeSwitch from "@/components/ThemeSwitch";
import { advance, HIT, LABEL } from "@/components/furniture";
import { ARTICLES, type ArticleId } from "@/lib/stage/articles";
import { useOpenOnClick } from "@/lib/stage/click";

/**
 * Size text to span its container.
 *
 * Headlines are set in `cqw` against the nearest `.fit` ancestor, so one
 * component fills a 220px rail and a 900px well without per-word tuning (the
 * advance figures are in furniture.ts). `max` keeps the hierarchy: the
 * masthead outranks everything however short the word is.
 */
function fillSize(text: string, max: string, min = "1rem"): string {
  return `clamp(${min}, ${((0.92 * 100) / advance(text)).toFixed(1)}cqw, ${max})`;
}

/**
 * The projects' names, each a full description (Oct 29: "Custom Digital
 * Watch", not "Watch"), at one size across the tiles: the longest one spans
 * its tile, on one line, inside the tile's padding.
 */
const TITLES = {
  watch: "Custom Digital Watch",
  player: "Tiny Music Player",
  drone: "Classroom Drone",
  fractals: "Fractals",
  attractors: "Chaotic Attractors",
  outbox: "Agent Outbox",
  camera: "Retro CCD Camera",
} as const;
/**
 * The longest title fills the tile's line beside "Open ↗" (Dec 12: the cue sits on the title's line, not above it):
 * the tile's width less its padding (2 × 16px) and room for the cue and its gap (72px), over the title's advance.
 */
const LONGEST = Math.max(...Object.values(TITLES).map(advance)).toFixed(3);
const TITLE_SIZE = `clamp(1.5rem, calc((100cqw - 104px) / ${LONGEST}), 4rem)`;

/**
 * The page's width. The margins either side are 17.25vw — 15% wider than the
 * 15vw they were (Oct 1), for a narrower, more newspaper-like column.
 */
const WELL = "clamp(320px, 65.5vw, 1310px)";

/**
 * Says the thing opens, on the label line, for readers with no hover to find
 * out with. The whole article is the link; this is only its sign.
 */
function OpenCue({ className = "" }: { className?: string }) {
  return (
    <span aria-hidden className={`whitespace-nowrap transition-colors ${className}`}>
      Open ↗
    </span>
  );
}

/**
 * One project's tile (Oct 27: every project the same): its name with "Open ↗"
 * set right on the same line (Dec 12), and its art at 4:3 across the foot, bleeding to
 * the rules.
 *
 * The art is an empty slot a document-level layer sits over (see Stage), and
 * the whole tile opens on a single click.
 */
function Article({
  title,
  slot,
}: {
  title: string;
  slot: { id: ArticleId; ref: Ref<HTMLDivElement>; onOpen: () => void };
}) {
  const click = useOpenOnClick(slot.onOpen);
  return (
    <a
      href={ARTICLES[slot.id].route}
      data-article={slot.id}
      className="group fit relative flex cursor-pointer flex-col border-b border-dashed border-rule outline-none md:odd:border-r"
      aria-label={`Open ${title}`}
      draggable={false}
      {...click}
    >
      {/* Hover ring over the whole tile — words and art. A solid bone
          hairline that flickers on over the tile's dashed rules, bled 1px so
          it sits exactly on them. The art's layer sits above this section and
          takes the pointer there, so it mirrors its hover onto `data-hover`.
          Keyboard focus shows it too. */}
      <div
        aria-hidden
        className="ring-flicker pointer-events-none absolute -inset-x-px -top-px -bottom-px z-10 border border-bone"
      />
      <div className="px-4 pb-4 pt-4">
        {/* The cue on the title's line, set top right, the tops of its capitals level with the title's (Dec 12;
            2.5px up to meet them). A tile under 300px wide (two across on a tablet) can't hold both at the smallest
            title size, so there every tile sets it above the title, as before, and a row's tiles still match. */}
        <div
          className={
            "flex flex-col-reverse gap-y-1.5 " +
            "@min-[300px]:flex-row @min-[300px]:items-start @min-[300px]:justify-between @min-[300px]:gap-x-4"
          }
        >
          <h2
            className="font-serif-ui whitespace-nowrap uppercase leading-[0.86] tracking-[-0.02em] text-bone"
            style={{ fontSize: TITLE_SIZE }}
          >
            {title}
          </h2>
          <OpenCue
            className={
              `${LABEL} self-end @min-[300px]:-mt-[2.5px] @min-[300px]:self-start ` +
              "group-hover:text-bone group-focus-visible:text-bone group-data-[hover]:text-bone"
            }
          />
        </div>
      </div>
      {/* The art, the same 4:3 in every tile, set at the foot so a row's tiles end level. */}
      <div className="mt-auto border-t border-dashed border-rule">
        <div ref={slot.ref} data-slot={slot.id} className="aspect-[4/3] w-full" />
      </div>
    </a>
  );
}

/** A link in the intro: a dashed hairline under it, solid bone on hover, as the letter's were. It opens in a new tab. */
const INLINE =
  "pointer-events-auto underline decoration-dashed decoration-1 decoration-dim underline-offset-[0.14em] " +
  "transition-colors hover:decoration-bone";

/**
 * The intro, a line at a time; every other line is stepped in. Shaped like rauno.me's: short lines, then the last two
 * run long and out over the globe, each ending on a name (Dec 12). The letter's two links and its end mark.
 */
const INTRO: ReactNode[] = [
  <>Hi, I&rsquo;m Avi.</>,
  <>I study robotics</>,
  <>at Maryland,</>,
  <>I&rsquo;m executive</>,
  <>
    director of{" "}
    <a href="https://startupshell.org/" className={INLINE} target="_blank" rel="noreferrer">
      Startup Shell
    </a>
  </>,
  <>
    and co-founder of{" "}
    <a href="https://www.bymrobotics.org/" className={INLINE} target="_blank" rel="noreferrer">
      BYM
    </a>
    .
    <EndMark size="0.5em" className="ml-[0.3em]" />
  </>,
];

/** The footer's links, set right; they open in a new tab. (The email left the page Oct 22.) */
const LINKS: readonly (readonly [string, string])[] = [
  ["LinkedIn", "https://www.linkedin.com/in/ay2609/"],
  ["GitHub", "https://github.com/ay2609"],
];

interface NewspaperProps {
  /** The <main> element, so the stage can recede it. */
  mainRef: Ref<HTMLElement>;
  /**
   * The empty boxes the articles appear to sit in. Each article's art is a
   * document-level layer positioned over its slot (see Stage), which is what
   * lets it fly to full screen without leaving the newspaper's flow.
   */
  slotRefs: Record<ArticleId, Ref<HTMLDivElement>>;
  /** Open an article. */
  onOpen: (id: ArticleId) => void;
}

/**
 * The front page as printed. Below the masthead, tiers whose wide column
 * swaps sides each time — the letter and the globe, then the work — so the
 * page zig-zags like a broadsheet. One column below 768px.
 */
export default function Newspaper({
  mainRef,
  slotRefs,
  onOpen,
}: NewspaperProps) {
  const openGlobe = useOpenOnClick(() => onOpen("globe"));
  return (
    <main
      ref={mainRef}
      className="mx-auto min-h-screen border-x border-rule"
      style={{ width: WELL }}
    >
      {/* 2 — The intro (Dec 12, from the /redesign draft, after rauno.me): in place of the letter and the globe's
          figure, one panel. A few words in the headline serif, a line at a time with every other line
          stepped in, over the globe, which stands still in its place at the right (on a phone, low on the panel).
          The panel is the box the globe's sweep turns into its stage, and the words are what slides out of it
          (Stage: data-lead, data-letter). */}
      {/* 1 — Masthead */}
      <header className="fit border-b border-dashed border-rule px-4 pb-[18px] pt-[44px]">
        {/* Above the name, whose glyphs overhang its box and would take the clicks. */}
        <div className={`${LABEL} relative z-10 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2`}>
          <ThemeSwitch />
          {/* Ticks aloud while hovered, with the sound on. */}
          <Clock className="text-bone" data-sfx="clock" />
        </div>
        <h1
          data-masthead
          data-ink="Avi Yadava"
          className="font-serif-ui mt-3 whitespace-nowrap uppercase leading-[0.82] tracking-[-0.03em] text-bone"
          style={{ fontSize: fillSize("Avi Yadava", "18rem", "2.4rem") }}
        >
          Avi Yadava
        </h1>
      </header>

      <section data-lead aria-label="Avi Yadava" className="hero border-b border-dashed border-rule">
        {/* The globe's layer lies over this square and takes the pointer (a click opens it); the square is a link to
            /globe for the keyboard and for a click before the page's script has started. */}
        <a
          href={ARTICLES.globe.route}
          aria-label="Open the globe"
          draggable={false}
          {...openGlobe}
          className="hero-globe outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-bone"
        >
          <div ref={slotRefs.globe} data-slot="globe" className="h-full w-full" />
        </a>
        <h2 data-letter className="hero-words font-serif-ui text-bone">
          {INTRO.map((line, i) => (
            <span key={i} className="hero-line" data-step={i % 2 === 1 || undefined}>
              <span style={{ animationDelay: `${120 + i * 70}ms` }}>{line}</span>
            </span>
          ))}
        </h2>
      </section>

      {/* A seam between the letter and the work: a band of isovalues in the
          page's own tone (Oct 22; it was a strip of ASCII), the width of the
          page, with the hub violet printed under it off register as a second
          ink. The cursor still strums it with the sound on (SoundBoard). */}
      <div aria-hidden data-sfx="seam" className="h-[96px] overflow-hidden border-b border-dashed border-rule">
        <IsoField palette="ink" scale={1.6} second />
      </div>

      {/* 3 — The work: equal tiles, two across (one on phones), each the same
          anatomy — name, its art at 4:3 — so a new
          project is one more tile. The owner's order (Nov 4): drone, watch;
          fractals, attractors; outbox, camera. The player is archived for now (Dec 12): its tile is off
          the page, but /player and its code stay, so it comes back by restoring the tile. */}
      <div className="grid grid-cols-1 md:grid-cols-2">
        <Article
          title={TITLES.drone}
          slot={{ id: "drone", ref: slotRefs.drone, onOpen: () => onOpen("drone") }}
        />
        <Article
          title={TITLES.watch}
          slot={{ id: "watch", ref: slotRefs.watch, onOpen: () => onOpen("watch") }}
        />
        <Article
          title={TITLES.fractals}
          slot={{ id: "fractals", ref: slotRefs.fractals, onOpen: () => onOpen("fractals") }}
        />
        <Article
          title={TITLES.attractors}
          slot={{ id: "attractors", ref: slotRefs.attractors, onOpen: () => onOpen("attractors") }}
        />
        <Article
          title={TITLES.outbox}
          slot={{ id: "outbox", ref: slotRefs.outbox, onOpen: () => onOpen("outbox") }}
        />
        <Article
          title={TITLES.camera}
          slot={{ id: "camera", ref: slotRefs.camera, onOpen: () => onOpen("camera") }}
        />
      </div>

      {/* 5 — The footer: a bar with the links, set right, and the mark closing the page, which is also the
          sound switch (Nov 6). */}
      <footer className="flex items-center justify-end gap-7 border-b border-dashed border-rule px-4 py-3.5">
        {/* The edition ends here. */}
        <div className="mr-auto flex">
          <SoundToggle />
        </div>
        {LINKS.map(([name, href]) => (
          <a
            key={name}
            href={href}
            target="_blank"
            rel="noreferrer"
            className={`${HIT} font-mono-ui text-[10px] uppercase tracking-[0.18em] text-bone transition-colors hover:text-dim`}
          >
            {name}
          </a>
        ))}
      </footer>
    </main>
  );
}
