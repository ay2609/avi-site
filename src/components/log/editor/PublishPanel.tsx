"use client";

import { useEffect, useRef, useState } from "react";

import { LABEL } from "@/components/furniture";
import { RESERVED_SLUGS, isValidSlug, slugify, today } from "@/lib/log/format";

import { TYPE } from "./Menu";
import type { Published } from "./store";

/** Where a publish has got to, from the click to the page being live. */
export type Pub =
  | { phase: "idle" }
  | { phase: "publishing" }
  | { phase: "committed"; slug: string }
  | { phase: "live"; slug: string }
  | { phase: "failed"; slug: string }
  | { phase: "error"; message: string };

interface PanelProps {
  title: string;
  published: Published | null;
  dek: string;
  pub: Pub;
  onSubmit: (post: { slug: string; date: string; dek: string }) => void;
  onClose: () => void;
}

const BUTTON = `${TYPE} cursor-pointer text-bone transition-colors enabled:hover:text-dim disabled:cursor-default disabled:text-dim`;

/**
 * Publishing: the address, the day and a line under the title, then one button.
 * The address is the title's, in lowercase; once a post is out it stays put
 * unless the writer unlocks it on purpose (moving a post breaks its old link).
 * After the click the panel is where you watch it go: saving, committed,
 * building, live.
 */
export default function PublishPanel({ title, published, dek: startDek, pub, onSubmit, onClose }: PanelProps) {
  const [slug, setSlug] = useState(published?.slug ?? slugify(title));
  const [date, setDate] = useState(published?.date ?? today());
  const [dek, setDek] = useState(startDek);
  const [unlocked, setUnlocked] = useState(!published);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sheet.current?.focus({ preventScroll: true });
  }, []);

  const busy = pub.phase === "publishing" || pub.phase === "committed";
  const done = pub.phase === "live";
  const problem = !title
    ? "Give it a title first: the first line, after a #."
    : RESERVED_SLUGS.has(slug)
      ? "The log uses that address itself. Pick another."
      : !isValidSlug(slug)
        ? "An address is lowercase letters, numbers and dashes."
        : !/^\d{4}-\d{2}-\d{2}$/.test(date)
          ? "Pick a day."
          : "";

  return (
    <div ref={sheet} tabIndex={-1} className="ed-sheet ed-menu" role="dialog" aria-label={published ? "Update" : "Publish"}>
      <form
        className="ed-column"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem && !busy && !done) onSubmit({ slug, date, dek: dek.replace(/\s+/g, " ").trim() });
        }}
      >
        <h2 className="font-serif-ui text-[1.9rem] leading-none tracking-[-0.01em]">{published ? "Update" : "Publish"}</h2>
        <p className="font-text-ui mt-3 text-[1.0625rem] leading-[1.5] text-dim">{title || "Untitled"}</p>

        <div className="mt-10 space-y-8">
          <label className="block">
            <span className={LABEL}>Address</span>
            {unlocked ? (
              <input
                className="ed-field ed-field-mono mt-1"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                disabled={busy || done}
              />
            ) : (
              <span className="mt-1 flex items-baseline justify-between gap-4 border-b border-dashed border-rule py-2">
                <span className="font-mono-ui text-base font-light">{slug}</span>
                <button type="button" onClick={() => setUnlocked(true)} className={`${BUTTON} text-dim hover:text-bone`}>
                  Change
                </button>
              </span>
            )}
            <span className={`${LABEL} mt-2 block normal-case tracking-[0.04em]`}>
              aviyadava.com/log/{slug || "…"}
              {published && unlocked && slug !== published.slug ? " — moves the post; the old address stops working" : ""}
            </span>
          </label>

          <label className="block">
            <span className={LABEL}>Day</span>
            <input
              type="date"
              className="ed-field ed-field-mono mt-1"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={busy || done}
            />
          </label>

          <label className="block">
            <span className={LABEL}>
              A line under the title <span className="normal-case tracking-normal opacity-70">(optional)</span>
            </span>
            <input
              className="ed-field mt-1"
              value={dek}
              maxLength={300}
              onChange={(e) => setDek(e.target.value)}
              disabled={busy || done}
            />
          </label>
        </div>

        <div className="mt-12 flex items-baseline gap-8">
          {!done && (
            <button type="submit" disabled={!!problem || busy} className={BUTTON}>
              {busy ? "Working…" : published ? "Update" : "Publish"}
            </button>
          )}
          <button type="button" onClick={onClose} className={`${BUTTON} text-dim enabled:hover:text-bone`}>
            {done || pub.phase === "committed" ? "Close" : "Cancel"}
          </button>
        </div>

        <p className={`${LABEL} mt-6 min-h-[3.4em] leading-[1.7]`} role="status">
          {problem && !busy && !done ? problem : <Progress pub={pub} />}
        </p>
      </form>
    </div>
  );
}

function Progress({ pub }: { pub: Pub }) {
  switch (pub.phase) {
    case "publishing":
      return <>Publishing…</>;
    case "committed":
      return <>Committed — building…</>;
    case "live":
      return (
        <>
          <span className="text-bone">Live ●</span>{" "}
          <a href={`/log/${pub.slug}`} target="_blank" rel="noopener noreferrer" className="text-bone underline decoration-dashed decoration-dim underline-offset-[0.22em] hover:decoration-bone">
            /log/{pub.slug} ↗
          </a>
        </>
      );
    case "failed":
      return <>The build failed. The post is committed; check the deploy.</>;
    case "error":
      return <>{pub.message}</>;
    default:
      return null;
  }
}
