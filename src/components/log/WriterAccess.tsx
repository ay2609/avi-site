"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

import { HIT, LABEL } from "@/components/furniture";
import { RESERVED_SLUGS } from "@/lib/log/format";
import { WRITER_KEY, isWriter } from "@/lib/log/writer";

/**
 * The ways into the editor from the log's own pages, for the one person who
 * has one. Nothing here is announced to a visitor: no hint, no label, no
 * element until the page knows this device has signed in to the editor.
 *
 * - `<WriterLink />`: a "Write" label in the header's nav row (on a post, "Edit"), shown only on a device that has
 *   signed in to the editor before (the editor remembers that in localStorage, lib/log/writer.ts).
 * - `<EditKeys />`: typing the letters e d i t, or a long press on the header's "Log" label (`data-log-home`) on a
 *   touch screen, opens the editor — on a post, with that post open for editing. Works for a first visit from a new
 *   device too: the editor asks for the passphrase and opens the post once you're in.
 */

/** Where the editor is: bare for a new post, `?edit=<slug>` on a post's own page. */
function editorFor(pathname: string | null): { href: string; editing: boolean } {
  const m = /^\/log\/([^/]+)\/?$/.exec(pathname ?? "");
  const slug = m && !RESERVED_SLUGS.has(m[1]) ? m[1] : null;
  return slug ? { href: `/log/write?edit=${encodeURIComponent(slug)}`, editing: true } : { href: "/log/write", editing: false };
}

function subscribe(onChange: () => void): () => void {
  const on = (e: StorageEvent) => (e.key === WRITER_KEY || e.key === null) && onChange();
  window.addEventListener("storage", on);
  return () => window.removeEventListener("storage", on);
}

export function WriterLink() {
  // Server and first client render agree on "no"; a writer's device gets the link a moment after.
  const writer = useSyncExternalStore(subscribe, isWriter, () => false);
  const { href, editing } = editorFor(usePathname());
  if (!writer) return null;
  return (
    // A plain link, not a client-side one: the editor reads ?edit= when it loads, so it should load fresh.
    <a href={href} className={`${LABEL} ${HIT} transition-colors hover:text-bone`}>
      {editing ? "Edit" : "Write"}
    </a>
  );
}

const WORD = "edit";
/** Each letter has this long after the last one. */
const GAP_MS = 1500;
const HOLD_MS = 700;
/** A finger drifts a little while it holds; past this it's a scroll or a swipe, not a press. */
const SLOP_PX = 10;

/** Whether typing goes to a field: then the letters are text, not a way in. */
function typing(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  return !!el && (el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable]"));
}

export function EditKeys() {
  const pathname = usePathname();

  useEffect(() => {
    const { href } = editorFor(pathname);
    const go = () => window.location.assign(href);

    // e, d, i, t in a row, a second and a half apart at most.
    let at = 0;
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || typing(e.target)) {
        at = 0;
        return;
      }
      const now = e.timeStamp;
      if (now - last > GAP_MS) at = 0;
      last = now;
      const key = e.key.toLowerCase();
      if (key === WORD[at]) at++;
      else at = key === WORD[0] ? 1 : 0;
      if (at === WORD.length) {
        at = 0;
        go();
      }
    };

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

    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", cancel, { passive: true });
    window.addEventListener("pointercancel", cancel, { passive: true });
    window.addEventListener("scroll", cancel, { passive: true, capture: true });
    window.addEventListener("contextmenu", onMenu);
    window.addEventListener("click", onClick, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cancel);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("scroll", cancel, true);
      window.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("click", onClick, true);
    };
  }, [pathname]);

  return null;
}
