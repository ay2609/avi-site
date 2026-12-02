"use client";

import type { CSSProperties } from "react";

import { useRouter } from "next/navigation";

import EndMark from "@/components/EndMark";
import { advance, DATA, HIT, WAY } from "@/components/furniture";
import { ARTICLES } from "@/lib/stage/articles";

const NAME = "Agent Outbox";
/** Its landing page and its code, set like the footer's links. */
const LINKS: readonly (readonly [string, string])[] = [
  ["Website", "https://agent-outbox.halcyn.dev/"],
  ["GitHub", "https://github.com/ay2609/agent-outbox"],
];
/** Three drafts; the middle one is the one signed and sent. */
const DRAFTS = ["Running 10 min late", "Still on for Friday?", "Thanks, see you soon"];

/**
 * Agent Outbox as an article: one picture of the gate it keeps, and a short column of words (no chapters). Two drafts
 * wait on the left; the third is signed at the dashed line and steps across to "sent". On the front page the picture
 * fills the box; opened, it moves over beside the column.
 */
export default function OutboxArticle({ open }: { open: boolean }) {
  const router = useRouter();
  return (
    // Closed, the column laid out under the box mustn't add to the length of the front page.
    <div className="fit relative h-full w-full bg-ink" style={{ overflow: open ? "visible" : "hidden" }}>
      <div
        className={`absolute inset-y-0 right-0 transition-[left] duration-500 ease-out ${
          open ? "left-0 @min-[560px]:left-[clamp(18rem,33cqw,24rem)]" : "left-0"
        }`}
      >
        <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid meet" aria-hidden className="h-full w-full">
          <g className="fill-dim font-mono-ui text-[10px] uppercase" style={{ letterSpacing: "0.18em" }}>
            <text x="24" y="30">Drafts</text>
            <text x="200" y="30" textAnchor="middle">Touch ID</text>
            <text x="376" y="30" textAnchor="end">Sent</text>
          </g>
          <line x1="200" y1="46" x2="200" y2="276" className="stroke-dim" strokeDasharray="3 4" />
          {DRAFTS.map((text, k) => (
            <g key={text} className={k === 1 ? "ob-draft" : undefined}>
              <text x="24" y={100 + 60 * k} className={`font-mono-ui text-[11px] ${k === 1 ? "fill-bone" : "fill-dim"}`}>
                {text}
              </text>
              <line x1="24" y1={108 + 60 * k} x2="182" y2={108 + 60 * k} className="stroke-rule" strokeDasharray="2 3" />
            </g>
          ))}
          <rect x="193" y="149" width="14" height="14" className="ob-sign fill-bone" />
        </svg>
      </div>

      {/* The words: a column beside the picture; under it on a phone, as in the walkthroughs. */}
      <article
        data-story
        aria-hidden={!open}
        className="pointer-events-auto absolute bottom-0 left-px top-px flex w-[clamp(18rem,33cqw,24rem)] flex-col overflow-y-auto border-r border-dashed border-rule bg-ink px-4 pt-4 @max-[559px]:inset-y-auto @max-[559px]:left-0 @max-[559px]:top-full @max-[559px]:h-[calc(100dvh-44px-75cqw)] @max-[559px]:w-full @max-[559px]:border-r-0 @max-[559px]:pt-2"
        style={{ visibility: open ? "visible" : "hidden" }}
      >
        <h3
          data-stage-headline="outbox"
          className="font-serif-ui shrink-0 uppercase leading-[0.86] tracking-[-0.02em] text-bone [font-size:clamp(2.25rem,7cqw,4.5rem)] [text-wrap:balance] @max-[559px]:whitespace-nowrap @max-[559px]:[font-size:min(2.25rem,var(--fit))]"
          style={{ "--fit": `${(92 / advance(NAME)).toFixed(2)}cqw` } as CSSProperties}
        >
          {NAME}
        </h3>
        <p className="story-in font-text-ui mt-3 shrink-0 text-[clamp(1.0625rem,1.85cqw,1.25rem)] leading-[1.4] text-bone @max-[559px]:text-[1.0625rem]">
          An AI agent can write drafts on my Mac, but it has no way to send them. I read each one and approve it with
          Touch ID, which signs the recipient and the exact text. A small separate program checks that signature before
          Messages sends anything, so a message changed after I approve it doesn&rsquo;t go. Nothing leaves my Mac
          except the messages themselves.
          <EndMark className="ml-[0.45em]" />
        </p>
        <div className="mt-5 flex shrink-0 gap-7">
          {LINKS.map(([name, href]) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noreferrer"
              tabIndex={open ? 0 : -1}
              className={`${DATA} ${HIT} text-bone transition-colors hover:text-dim`}
            >
              {name} ↗
            </a>
          ))}
        </div>
        {/* The way on: the page's last project, the Retro CCD Camera. */}
        <div className="sticky bottom-0 mt-auto flex shrink-0 items-center justify-end bg-ink pb-4 pt-5 @max-[559px]:pb-5">
          <button
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={() => router.replace(ARTICLES.camera.route)}
            className={`${WAY} text-bone hover:text-dim`}
          >
            <span className="border-b border-dashed border-dim pb-px">Retro CCD Camera</span> →
          </button>
        </div>
      </article>
    </div>
  );
}
