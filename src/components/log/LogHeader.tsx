import { HIT, LABEL } from "@/components/furniture";
import SwipeLink from "@/components/SwipeLink";
import ThemeSwitch from "@/components/ThemeSwitch";
import { EditKeys, WriterLink } from "@/components/log/WriterAccess";
import { LOG_WORD } from "@/lib/stage/swipe";

const LINK = `${HIT} transition-colors`;
// The name and "Log" sit 6px apart, so their 44px hit areas would overlap (and "Log" would take clicks on the
// name's lower half): each gives up 12px of its side of the gap, leaving 3px past the text on both.

/**
 * The log's masthead, three quiet lines (after seenaburns.com): the name,
 * which goes home with the front page sliding back in (typing "blog" on the
 * front page slides the other way, see BlogKeys); "Log", which goes to the newest
 * posts; and a row of Archive, RSS and the light/dark switch. The log's own links are plain
 * anchors: the pages are made by the Worker from the log's database (worker/site/), so each is a full load. No Instrument
 * Serif here — the posts' own titles are the only large type on the page.
 * `here` lights the row's link for the page you're on.
 */
export default function LogHeader({ here }: { here?: "archive" }) {
  return (
    <header className="log-head">
      <EditKeys />
      <p className={LABEL}>
        <SwipeLink href="/" direction="back" className={`${LINK} after:-bottom-[3px] hover:text-bone`}>
          <span aria-hidden>←</span> Avi Yadava
        </SwipeLink>
      </p>
      <p className={`${LABEL} mt-[6px]`}>
        <a href="/log" data-log-home className={`${LINK} text-bone after:-top-[3px] hover:text-dim`}>
          {LOG_WORD}
        </a>
      </p>
      <nav aria-label="Log" className={`${LABEL} mt-[22px] flex items-baseline justify-between gap-4`}>
        <span className="flex items-baseline gap-4">
          <a
            href="/log/archive"
            aria-current={here === "archive" ? "page" : undefined}
            className={`${LINK} ${here === "archive" ? "text-bone" : "hover:text-bone"}`}
          >
            Archive
          </a>
          <a href="/log/feed.xml" className={`${LINK} hover:text-bone`}>
            RSS
          </a>
          <WriterLink />
        </span>
        <ThemeSwitch />
      </nav>
    </header>
  );
}
