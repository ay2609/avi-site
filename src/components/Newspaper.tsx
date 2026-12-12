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

/** Body copy, in the text face — Instrument Serif is for titles only. */
const PROSE = "font-text-ui text-[1.125rem] leading-[1.6] text-bone";

/** A link inside prose: a dashed hairline under it, solid bone on hover. */
const INLINE =
  "underline decoration-dashed decoration-1 decoration-dim underline-offset-[0.22em] transition-colors hover:decoration-bone";

/**
 * The page's width. The margins either side are 17.25vw — 15% wider than the
 * 15vw they were (Oct 1), for a narrower, more newspaper-like column.
 */
const WELL = "clamp(320px, 65.5vw, 1310px)";

/** A column of a tier: stacks its articles, the last one taking any slack. */
const COLUMN = "flex min-w-0 flex-col";
const RULE_R = "md:border-r md:border-dashed md:border-rule";

/** A link inside prose; it opens in a new tab. */
function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={INLINE} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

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
 * set right on the same line (Dec 12), a line of copy, and its art at 4:3 across the foot, bleeding to
 * the rules.
 *
 * The art is an empty slot a document-level layer sits over (see Stage), and
 * the whole tile opens on a single click.
 */
function Article({
  title,
  dek,
  slot,
}: {
  title: string;
  dek?: ReactNode;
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
        {dek && <p className="font-text-ui mt-3 max-w-[30rem] text-[0.95rem] leading-[1.5] text-dim">{dek}</p>}
      </div>
      {/* The art, the same 4:3 in every tile, set at the foot so a row's tiles end level. */}
      <div className="mt-auto border-t border-dashed border-rule">
        <div ref={slot.ref} data-slot={slot.id} className="aspect-[4/3] w-full" />
      </div>
    </a>
  );
}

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

      {/* 2 — Lead left: the letter. Rail right: the globe as its figure. */}
      <div className="grid grid-cols-1 md:grid-cols-[17fr_10fr]">
        <section className={`${COLUMN} ${RULE_R} fit border-b border-dashed border-rule px-4 pb-10 pt-4`}>
          <h2
            className="font-serif-ui mt-2 leading-[0.9] tracking-[-0.02em] text-bone"
            style={{ fontSize: "clamp(2.5rem, 9cqw, 5rem)" }}
          >
            Hi, I&rsquo;m Avi.
          </h2>
          <div className={`${PROSE} mt-6 max-w-[36rem] space-y-4`}>
            <p>
              I&rsquo;m a student at the University of Maryland, studying computer science and robotics.
              I&rsquo;m most interested in embedded work, and in the places where software, hardware and
              design meet.
            </p>
            <p>
              I&rsquo;m the executive director of <A href="https://startupshell.org/">Startup Shell</A>, and
              I&rsquo;m building <A href="https://www.bymrobotics.org/">BYM</A> (Build Young Minds), a drone
              robotics education startup. I&rsquo;m also currently working as a robotics engineering intern
              for a UMD research lab.
              <EndMark className="ml-[0.45em]" />
            </p>
          </div>
        </section>

        {/* The globe's layer covers the square and takes the pointer (a click
            opens it); the box under it is a link to /globe, for the keyboard
            and for a click before the page's script has started. */}
        <figure className={`${COLUMN} border-b border-dashed border-rule`}>
          <a
            href={ARTICLES.globe.route}
            aria-label="Open the globe"
            draggable={false}
            {...openGlobe}
            className="block outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-bone"
          >
            <div ref={slotRefs.globe} data-slot="globe" className="aspect-square w-full" />
          </a>
          {/* The caption opens the globe too, as an article's headline does. */}
          <figcaption className="flex-1 border-t border-dashed border-rule">
            <a
              href={ARTICLES.globe.route}
              tabIndex={-1}
              aria-hidden
              draggable={false}
              {...openGlobe}
              className={`${LABEL} group flex h-full cursor-pointer justify-end px-4 pb-4 pt-3`}
            >
              <OpenCue className="group-hover:text-bone" />
            </a>
          </figcaption>
        </figure>
      </div>

      {/* A seam between the letter and the work: a band of isovalues in the
          page's own tone (Oct 22; it was a strip of ASCII), the width of the
          page, with the hub violet printed under it off register as a second
          ink. The cursor still strums it with the sound on (SoundBoard). */}
      <div aria-hidden data-sfx="seam" className="h-[96px] overflow-hidden border-b border-dashed border-rule">
        <IsoField palette="ink" scale={1.6} second />
      </div>

      {/* 3 — The work: equal tiles, two across (one on phones), each the same
          anatomy — name, a line, its art at 4:3 — so a new
          project is one more tile. The owner's order (Nov 4): drone, watch;
          fractals, player; attractors, outbox. */}
      <div className="grid grid-cols-1 md:grid-cols-2">
        <Article
          title={TITLES.drone}
          dek={
            <>
              The drone I spec&rsquo;d for BYM, the drone education company I co-founded.
            </>
          }
          slot={{ id: "drone", ref: slotRefs.drone, onOpen: () => onOpen("drone") }}
        />
        <Article
          title={TITLES.watch}
          dek={
            <>
              My freshman-year project: a smartwatch designed from nothing, the board in KiCad and the firmware
              in C.
            </>
          }
          slot={{ id: "watch", ref: slotRefs.watch, onOpen: () => onOpen("watch") }}
        />
        <Article
          title={TITLES.fractals}
          dek={
            <>
              Live ports of the Python I wrote in high school, from the Mandelbrot set to the Julia sets, in the
              colour maps I picked back then.
            </>
          }
          slot={{ id: "fractals", ref: slotRefs.fractals, onOpen: () => onOpen("fractals") }}
        />
        <Article
          title={TITLES.player}
          dek={
            <>
              What I&rsquo;m building now: a pocket player for lossless files and wired headphones, with a tiny
              screen for the album art.
            </>
          }
          slot={{ id: "player", ref: slotRefs.player, onOpen: () => onOpen("player") }}
        />
        <Article
          title={TITLES.attractors}
          dek={
            <>
              Mathematically defined objects which attract points; each frame coloured like the fractals, by how
              fast a point reaches the attractor.
            </>
          }
          slot={{ id: "attractors", ref: slotRefs.attractors, onOpen: () => onOpen("attractors") }}
        />
        <Article
          title={TITLES.outbox}
          dek={<>A mass messaging system where Claude, or any AI agent, drafts personalised iMessages to a whole list, and sends them once I approve with Touch ID.</>}
          slot={{ id: "outbox", ref: slotRefs.outbox, onOpen: () => onOpen("outbox") }}
        />
        <Article
          title={TITLES.camera}
          dek={<>A handheld camera built around a real analog security camera, with a small Linux computer and a live screen.</>}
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
