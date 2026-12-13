"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

import { HIT, LABEL } from "@/components/furniture";
import { RESERVED_SLUGS } from "@/lib/log/format";
import { WRITER_KEY, isWriter } from "@/lib/log/writer";
import { useTypedWord } from "@/lib/typed-word";

/**
 * The ways into the editor from the log's own pages, for the one person who
 * has one. Nothing here is announced to a visitor: no hint, no label, no
 * element until the page knows this device has signed in to the editor.
 *
 * - `<WriterLink />`: a "Write" label in the header's nav row (on a post, "Edit"), shown only on a device that has
 *   signed in to the editor before (the editor remembers that in localStorage, lib/log/writer.ts).
 * - `<EditKeys />`: typing the letters e d i t, a double tap anywhere on the page that isn't a link or a control, or a
 *   long press on the header's "Log" label (`data-log-home`), both on a touch screen, opens the editor — on a post, with that post open for editing. Works for a first visit from a new
 *   device too: the editor asks for the passphrase and opens the post once you're in.
 *
 * Both take `area="pics"` on the picture diary's pages (PicsHeader), where the editor is /pics/write and a set's
 * own page opens that set; without it they are the log's, as they were.
 */

export type Area = "log" | "pics";

/** Paths under /pics that are not a set's address. */
const PICS_RESERVED = new Set(["write", "archive", "img"]);

/** Where the editor is: bare for a new post, `?edit=<slug>` on a post's own page (a set's id, in the diary). */
function editorFor(pathname: string | null, area: Area = "log"): { href: string; editing: boolean } {
  if (area === "pics") {
    const set = /^\/pics\/([^/]+)\/?$/.exec(pathname ?? "")?.[1];
    return set && !PICS_RESERVED.has(set)
      ? { href: `/pics/write?edit=${encodeURIComponent(set)}`, editing: true }
      : { href: "/pics/write", editing: false };
  }
  const m = /^\/log\/([^/]+)\/?$/.exec(pathname ?? "");
  const slug = m && !RESERVED_SLUGS.has(m[1]) ? m[1] : null;
  return slug ? { href: `/log/write?edit=${encodeURIComponent(slug)}`, editing: true } : { href: "/log/write", editing: false };
}

function subscribe(onChange: () => void): () => void {
  const on = (e: StorageEvent) => (e.key === WRITER_KEY || e.key === null) && onChange();
  window.addEventListener("storage", on);
  return () => window.removeEventListener("storage", on);
}

export function WriterLink({ area }: { area?: Area } = {}) {
  // Server and first client render agree on "no"; a writer's device gets the link a moment after.
  const writer = useSyncExternalStore(subscribe, isWriter, () => false);
  const { href, editing } = editorFor(usePathname(), area);
  if (!writer) return null;
  return (
    // A plain link, not a client-side one: the editor reads ?edit= when it loads, so it should load fresh.
    <a href={href} className={`${LABEL} ${HIT} transition-colors hover:text-bone`}>
      {editing ? "Edit" : "Write"}
    </a>
  );
}

const WORD = "edit";
const HOLD_MS = 700;
/** A finger drifts a little while it holds; past this it's a scroll or a swipe, not a press. */
const SLOP_PX = 10;
/** A tap is down and up within this; two taps make a double tap within `TWICE_MS` and `TWICE_PX` of each other. */
const TAP_MS = 300;
const TWICE_MS = 350;
const TWICE_PX = 40;

/** Whether a touch lands on something that does a thing of its own: a link, a control, a field. */
const active = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest("a, button, input, textarea, select, label, [contenteditable], [role=button]");

export function EditKeys({ area }: { area?: Area } = {}) {
  const pathname = usePathname();

  // e, d, i, t in a row (lib/typed-word.ts).
  useTypedWord(WORD, () => window.location.assign(editorFor(pathname, area).href));

  useEffect(() => {
    const { href } = editorFor(pathname, area);
    const go = () => window.location.assign(href);

    // A long press on the header's "Log" label, with a finger. The press is the whole gesture: no menu, no
    // selection, and the click that lets go of it is swallowed so it doesn't also follow the link to /log.
    let timer: number | undefined;
    let from: { x: number; y: number } | null = null;
    let fired = 0;
    const home = (t: EventTarget | null) => (t instanceof Element ? t.closest("[data-log-home]") : null);
    const cancel = () => {
      window.clearTimeout(timer);
      from = null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !home(e.target)) return;
      from = { x: e.clientX, y: e.clientY };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        from = null;
        fired = Date.now();
        go();
      }, HOLD_MS);
    };
    const onMove = (e: PointerEvent) => {
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP_PX) cancel();
    };
    const onMenu = (e: Event) => {
      if (home(e.target)) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (Date.now() - fired < 800 && home(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    // A double tap with a finger, anywhere but on a link or a control. (globals.css gives the site
    // `touch-action: manipulation`, so the browser doesn't spend the double tap on zooming.)
    let tap: { x: number; y: number; t: number } | null = null;
    let last: { x: number; y: number; t: number } | null = null;
    const onTapDown = (e: PointerEvent) => {
      tap = e.pointerType === "touch" && e.isPrimary && !active(e.target) ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
    };
    const onTapMove = (e: PointerEvent) => {
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > SLOP_PX) tap = null;
    };
    const onTapUp = (e: PointerEvent) => {
      const t = tap;
      tap = null;
      if (!t || e.timeStamp - t.t > TAP_MS) return;
      if (last && t.t - last.t < TWICE_MS && Math.hypot(t.x - last.x, t.y - last.y) < TWICE_PX) {
        last = null;
        go();
        return;
      }
      last = t;
    };
    const onTapCancel = () => {
      tap = null;
      last = null;
    };

    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", cancel, { passive: true });
    window.addEventListener("pointerdown", onTapDown, { passive: true });
    window.addEventListener("pointermove", onTapMove, { passive: true });
    window.addEventListener("pointerup", onTapUp, { passive: true });
    window.addEventListener("pointercancel", onTapCancel, { passive: true });
    window.addEventListener("scroll", onTapCancel, { passive: true, capture: true });
    window.addEventListener("pointercancel", cancel, { passive: true });
    window.addEventListener("scroll", cancel, { passive: true, capture: true });
    window.addEventListener("contextmenu", onMenu);
    window.addEventListener("click", onClick, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cancel);
      window.removeEventListener("pointerdown", onTapDown);
      window.removeEventListener("pointermove", onTapMove);
      window.removeEventListener("pointerup", onTapUp);
      window.removeEventListener("pointercancel", onTapCancel);
      window.removeEventListener("scroll", onTapCancel, true);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("scroll", cancel, true);
      window.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("click", onClick, true);
    };
  }, [pathname, area]);

  return null;
}
