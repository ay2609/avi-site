"use client";

import { type Ref, useSyncExternalStore } from "react";

import { HIT, LABEL } from "@/components/furniture";
import ThemeSwitch from "@/components/ThemeSwitch";
import IsoField from "@/lib/iso/IsoField";
import type { Article } from "@/lib/stage/articles";

/** The side fields only exist where there's room for them (not a phone), so a phone doesn't pay for two canvases. */
const WIDE = "(min-width: 640px)";
const onWide = (fn: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
};
const useWide = () => useSyncExternalStore(onWide, () => window.matchMedia(WIDE).matches, () => false);

/** The cells beside the box, left and right, between the rules above and below it. */
const SIDES = [
  { left: 0, width: "var(--sx)", top: "var(--sy)", height: "var(--sh)" },
  { left: "calc(var(--sx) + var(--sw))", right: 0, top: "var(--sy)", height: "var(--sh)" },
];

/**
 * The periphery of an expanded article: the newspaper's grid, grown to the
 * viewport. The article's box is `--sx --sy --sw --sh` (set by the stage);
 * its four edges extend as dashed hairlines to the screen edges, which
 * leaves four bands around it: light and dark, and Back, above (Nov 4: no kicker), the
 * controls below, and at the sides the front page's isovalues, quieter and flatter (Nov 6). Back reads just "Back" (Dec 12: Esc is
 * still the key, unnamed); touch screens put an arrow before it and get swipes rather than a wheel.
 *
 * Rule geometry is set from JS (see Stage.placeRules). The chrome fades in over
 * the page as the art flies, and its text comes in with the article's words, a
 * block at a time (`data-typed` marks the bands' words). Keyed by article so a
 * change of copy remounts the text nodes.
 */
export default function StageChrome({
  chromeRef,
  article,
  live,
  onClose,
}: {
  chromeRef: Ref<HTMLDivElement>;
  article: Article;
  /** Make the side fields (they draw only while the stage shows: see IsoField). */
  live: boolean;
  onClose: () => void;
}) {
  const rule = "absolute border-dashed border-rule";
  const band = `${LABEL} absolute flex`;
  const wide = useWide();

  return (
    // The box starts empty (0 × 0) until the stage places one, so the side fields, made ahead of the first open,
    // start as nothing rather than full-screen fields set up at idle (that cost the GPU a quarter of a second).
    <div
      ref={chromeRef}
      data-stage-chrome
      className="invisible fixed inset-0 z-20 bg-ink [--sh:0px] [--sw:0px] [--sx:0px] [--sy:0px]"
    >
      {/* The margins beside the box, filled with the front page's seam (the owner's pick over the corners, Nov 6):
          under the rules, so they still frame it. Not on a phone, where the margins are slivers. */}
      {live &&
        wide &&
        !article.sweep &&
        SIDES.map((style, k) => (
          <div key={k} aria-hidden className="absolute overflow-hidden max-sm:hidden" style={style}>
            {/* Quieter than the seam: wider contours, nearer the ground, and flatter (short trails: the seam's
                stacked terraces were too much here). Anchored, so the boxes are windows onto one field rather
                than the same picture over again. */}
            <IsoField palette="ink" cell={125} strength={0.45} second anchored depth={0.3} />
          </div>
        ))}
      <div data-rule="x0" className={`${rule} border-t`} />
      <div data-rule="x1" className={`${rule} border-t`} />
      <div data-rule="y0" className={`${rule} border-l`} />
      <div data-rule="y1" className={`${rule} border-l`} />

      <div key={article.id} className="contents">
        {/* Top band: the switch beside Back, set right; where the box is narrow (a phone), the switch goes left. */}
        <div
          className={`${band} @container items-center gap-6 px-4`}
          style={{ left: "var(--sx)", width: "var(--sw)", top: 0, height: "var(--sy)" }}
        >
          {/* Not typed: its words change, and the typing splits them. */}
          <div className="ml-auto @max-[479px]:ml-0">
            <ThemeSwitch />
          </div>
          <button
            data-typed
            type="button"
            onClick={onClose}
            className={`${HIT} cursor-pointer whitespace-nowrap uppercase text-bone transition-colors hover:text-dim @max-[479px]:ml-auto`}
          >
            <span className="hidden pointer-coarse:inline">← </span>
            Back
          </button>
        </div>

        {/* Bottom band — how to work the art, set right. The mouse's words are
            too long for a phone's band, so a narrow window with a mouse shows none. */}
        <div
          className={`${band} items-center justify-end gap-4 px-4`}
          style={{
            left: "var(--sx)",
            width: "var(--sw)",
            top: "calc(var(--sy) + var(--sh))",
            bottom: 0,
          }}
        >
          {/* Whose data the art is drawn from: in the band's bottom-left corner, under the line the words sit on,
              a size smaller and quieter, one source a line (Dec 12, the globe's cables and towers). */}
          {article.credit && (
            <span className="absolute bottom-2.5 left-4 flex flex-col text-[8px] leading-[1.5] tracking-[0.14em] opacity-60">
              {article.credit.split(" · ").map((c) => (
                <span key={c} className="whitespace-nowrap">
                  {c}
                </span>
              ))}
            </span>
          )}
          {/* With something set under the art, that says how it works instead. */}
          <span
            data-typed
            className={`whitespace-nowrap max-sm:hidden pointer-coarse:hidden ${article.foot ? "hidden" : ""}`}
          >
            {article.controls}
          </span>
          {/* An article with words on a phone has them in this band's place, with its own way on. */}
          {!article.foot && (
            <span
              data-typed
              className={`hidden whitespace-nowrap pointer-coarse:inline ${article.reads ? "max-sm:pointer-coarse:hidden" : ""}`}
            >
              {article.touch}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
