"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import ThemeSwitch from "@/components/ThemeSwitch";
import { formatDate, today } from "@/lib/log/format";

import type { VersionRow } from "./api";
import { type Listing, type Prefs, type Published, mergeListings, listLocal } from "./store";
import type { Link } from "./sync";

/**
 * The menu: what the editor keeps out of the way until asked (Esc, or the word
 * at the top right). A page of its own in the same column as the writing, in
 * the site's furniture — mono labels, dashed rules — with the text hidden
 * behind it: new, the drafts, everything already on the log (a click opens it
 * for editing; the box at its right shows it on the blog or hides it, at once),
 * preview, publishing, this draft's versions, export, the two writing modes,
 * the theme, signing in and out.
 */

/** The furniture's type without its colour, for labels that are lit (bone) rather than dim. */
export const TYPE = "font-mono-ui text-[10px] uppercase tracking-[0.18em]";
/**
 * The menu's own type: a size up from the furniture and tracked tighter, so a page of it reads at a glance
 * (Dec 10: at 10px and spread out it was "too spaced out and a bit hard to see").
 */
const MENU = "font-mono-ui text-[12px] uppercase tracking-[0.12em]";
const QUIET = `${MENU} text-dim`;
/** Rows sit close; a finger gets a taller one. */
const PAD = "py-[6px] pointer-coarse:py-[7px]";
const ROW = `flex w-full cursor-pointer items-baseline justify-between gap-4 text-left transition-colors ${PAD}`;
const RULE = "border-t border-dashed border-rule";

/** A post's box that was just ticked or unticked, until the server has answered: which way it's going. */
export interface Flight {
  visible: boolean;
}

interface MenuProps {
  current: string;
  published: Published | null;
  /** The preview is what's showing. */
  previewing: boolean;
  /** Is there anything written to publish or preview. */
  hasTitle: boolean;
  prefs: Prefs;
  link: Link;
  mac: boolean;
  /** The title of a post the writer is waiting to sign in to edit, if one is. */
  want: string | null;
  /** The server's drafts, if we're signed in to ask. */
  loadServerList: () => Promise<Listing[] | null>;
  /** Posts being hidden or shown (by address), and a number that moves when one has changed, so the lists are read again. */
  flights: Record<string, Flight>;
  listVersion: number;
  /** The open draft's saved versions, newest first; null when there's no asking. */
  loadVersions: () => Promise<VersionRow[] | null>;
  /** How many devices are signed in. */
  loadDevices: () => Promise<number | null>;
  onNew: () => void;
  onOpen: (l: Listing) => void;
  /** Hides or shows a post (by its draft's id); null once it's done, else a line to show. */
  onVisible: (slug: string, title: string, draftId: string, visible: boolean) => Promise<string | null>;
  /** Puts an old version back as the open draft; null once it's back, else a line to show. */
  onRestore: (version: number) => Promise<string | null>;
  /** Builds the zip of everything and hands it to the browser; null once it has, else a line to show. */
  onExport: () => Promise<string | null>;
  onPreview: () => void;
  onPublish: () => void;
  onDelete: () => Promise<void>;
  onPrefs: (next: Prefs) => void;
  onSignIn: (passphrase: string) => Promise<string | null>;
  onSignOut: () => void;
  onSignOutEverywhere: () => Promise<string | null>;
}

export default function Menu(p: MenuProps) {
  const sheet = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState<Listing[]>(listLocal);
  const [note, setNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"delete" | null>(null);
  const [exporting, setExporting] = useState(false);
  const { loadServerList, link, listVersion } = p;

  // The server's drafts, again whenever we become signed in (signing in is done from this menu).
  useEffect(() => {
    let live = true;
    loadServerList().then((remote) => {
      if (live && remote) setDrafts(mergeListings(listLocal(), remote));
    });
    return () => {
      live = false;
    };
  }, [loadServerList, link, listVersion]);

  // The page takes focus so Esc works at once, unless the passphrase field is about to.
  useEffect(() => {
    if (!p.want) sheet.current?.focus({ preventScroll: true });
  }, [p.want]);

  const toggle = async (r: LogRow, visible: boolean) => {
    setNote(null);
    setNote(await p.onVisible(r.slug, r.title, r.draft.id, visible));
  };

  const exportAll = async () => {
    setNote(null);
    setExporting(true);
    setNote(await p.onExport());
    setExporting(false);
  };

  const mod = p.mac ? "⌘" : "Ctrl+";

  return (
    <div ref={sheet} tabIndex={-1} className="ed-sheet ed-menu" role="dialog" aria-label="Menu">
      <div className="ed-column">
        <Group first>
          <Row onClick={p.onNew} keys={`${mod}${p.mac ? "⇧" : "Shift+"}N`}>
            New
          </Row>
          <Row onClick={p.onPreview} keys={`${mod}P`}>
            {p.previewing ? "Edit" : "Preview"}
          </Row>
        </Group>

        <Group>
          <p className={`${QUIET} pb-1`}>Drafts</p>
          <ul>
            {drafts
              .filter((l) => !l.published)
              .map((l) => (
                <Item
                  key={l.id}
                  title={l.title || "Untitled"}
                  date={short(today(new Date(l.updated)))}
                  current={l.id === p.current}
                  onClick={() => p.onOpen(l)}
                />
              ))}
            {!drafts.some((l) => !l.published) && <li className={`${QUIET} ${PAD}`}>None yet</li>}
          </ul>
        </Group>

        <Group>
          <p className={`${QUIET} pb-1`}>On the log</p>
          <ul>
            {onTheLog(drafts).map((r) => (
              <Item
                key={r.slug}
                title={r.title}
                date={short(r.date)}
                edited={r.draft.edited}
                hidden={r.hidden}
                flight={p.flights[r.slug]}
                current={r.draft.id === p.current}
                onClick={() => p.onOpen(r.draft)}
                onVisible={(visible) => void toggle(r, visible)}
                locked={p.link !== "in"}
              />
            ))}
            {!drafts.some((l) => l.published) && <li className={`${QUIET} ${PAD}`}>None yet</li>}
          </ul>
          {note && (
            <p className={`${QUIET} pt-1`} role="status">
              {note}
            </p>
          )}
        </Group>

        <Versions link={p.link} current={p.current} loadVersions={p.loadVersions} onRestore={p.onRestore} />

        <Group>
          <Row onClick={p.onPublish} disabled={!p.hasTitle} hint={p.hasTitle ? undefined : "Needs a title"}>
            {p.published ? "Update…" : "Publish…"}
          </Row>
          {confirm === "delete" ? (
            <Confirm
              question={p.published ? "Delete this post and its draft?" : "Delete this draft?"}
              onYes={async () => {
                setConfirm(null);
                await p.onDelete();
              }}
              onNo={() => setConfirm(null)}
            />
          ) : (
            <Row
              onClick={() => setConfirm("delete")}
              disabled={!!p.published && !p.published.hidden}
              hint={p.published && !p.published.hidden ? "Hide it first" : undefined}
            >
              Delete
            </Row>
          )}
        </Group>

        <Group>
          <Row
            onClick={() => void exportAll()}
            disabled={p.link !== "in" || exporting}
            hint={p.link !== "in" ? "Sign in first" : exporting ? "Working…" : "A zip of everything"}
          >
            Export all
          </Row>
        </Group>

        <Group>
          <Toggle
            on={p.prefs.typewriter}
            onClick={() => p.onPrefs({ ...p.prefs, typewriter: !p.prefs.typewriter })}
            note="Holds the line you're on mid-screen"
          >
            Typewriter
          </Toggle>
          <Toggle
            on={p.prefs.focus}
            onClick={() => p.onPrefs({ ...p.prefs, focus: !p.prefs.focus })}
            note="Dims everything but the paragraph you're in"
          >
            Focus
          </Toggle>
          <div className={`${ROW} cursor-default`}>
            <span className={QUIET}>Theme</span>
            <span className="[&>div]:text-[12px] [&>div]:tracking-[0.12em] [&_button]:tracking-[0.12em]">
              <ThemeSwitch />
            </span>
          </div>
        </Group>

        <Group>
          <Account
            link={p.link}
            want={p.want}
            loadDevices={p.loadDevices}
            onSignIn={p.onSignIn}
            onSignOut={p.onSignOut}
            onSignOutEverywhere={p.onSignOutEverywhere}
          />
          <a
            href="/log"
            target="_blank"
            rel="noopener noreferrer"
            className={`${QUIET} ${ROW} hover:text-bone`}
          >
            <span>View log</span>
            <span>↗</span>
          </a>
        </Group>
      </div>
    </div>
  );
}

/** "Dec 10", with the year only once it isn't this one's. */
function short(date: string): string {
  return formatDate(date).replace(`, ${new Date().getFullYear()}`, "");
}

interface LogRow {
  slug: string;
  title: string;
  date: string;
  draft: Listing;
  /** Taken off the blog; still listed here so it can be ticked back on. */
  hidden: boolean;
}

/** Every post on the log, hidden ones too (they stay listed to be ticked back on): the drafts that are published. */
function onTheLog(drafts: Listing[]): LogRow[] {
  const rows: LogRow[] = [];
  for (const draft of drafts) {
    const p = draft.published;
    if (p) rows.push({ slug: p.slug, title: draft.title || "Untitled", date: p.date, draft, hidden: !!p.hidden });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

/**
 * A draft or a post in a list: its title as the log sets titles, then what's special about it ("hidden", "edited"
 * or "Hiding…" while its box is on its way) and its day. A post on the log has a box at the right: ticked, it's on
 * the blog; unticked, it's hidden (and dimmed, but still here to tick back on). A tick takes effect at once; the box
 * holds still only for the moment the server takes to answer.
 */
function Item({
  title,
  date,
  edited,
  hidden,
  flight,
  current,
  onClick,
  onVisible,
  locked = false,
}: {
  title: string;
  date: string;
  edited?: boolean;
  /** Present for a post on the log; its box is ticked unless this is true. */
  hidden?: boolean;
  flight?: Flight;
  current: boolean;
  onClick: () => void;
  onVisible?: (visible: boolean) => void;
  /** Signed out: the box shows where the post stands but can't change it (the server would refuse). */
  locked?: boolean;
}) {
  const busy = !!flight || locked;
  const off = flight ? !flight.visible : !!hidden;
  const label = flight ? (flight.visible ? "Showing…" : "Hiding…") : hidden ? "hidden" : edited ? "edited" : null;
  return (
    <li className="flex items-baseline gap-6">
      <button
        type="button"
        onClick={onClick}
        aria-current={current ? "true" : undefined}
        className={`flex min-w-0 flex-1 cursor-pointer items-baseline justify-between gap-5 py-[3px] text-left pointer-coarse:py-[5px] transition-colors ${
          current ? "text-bone" : "text-dim hover:text-bone"
        } ${off ? "opacity-70" : ""}`}
      >
        <span className="font-serif-ui min-w-0 truncate text-[1.3rem] leading-[1.15]">{title}</span>
        <span className={`${MENU} flex shrink-0 items-baseline gap-3 text-inherit`}>
          {label && <span className={flight || hidden ? undefined : "opacity-70"}>{label}</span>}
          {date}
        </span>
      </button>
      {onVisible && (
        // Eleven pixels of box; the label around it carries the 44px of hit area a thumb needs (a ::after, like HIT).
        <label
          className={`relative flex shrink-0 items-center self-center after:absolute after:-inset-x-[10px] after:-inset-y-[10px] after:content-[''] pointer-coarse:after:-inset-x-[17px] pointer-coarse:after:-inset-y-[17px] ${
            busy ? "cursor-default" : "cursor-pointer"
          }`}
        >
          <input
            type="checkbox"
            checked={!off}
            aria-checked={!off}
            aria-label={`${title}: shown on the log`}
            aria-busy={!!flight || undefined}
            disabled={busy}
            onChange={(e) => onVisible(e.target.checked)}
            className="m-0 size-[11px] cursor-[inherit] appearance-none rounded-none border border-bone bg-transparent outline-offset-[4px] checked:bg-bone focus-visible:outline focus-visible:outline-1 focus-visible:outline-bone disabled:opacity-50"
          />
        </label>
      )}
    </li>
  );
}

/** A setting that's on or off, with a line under its name saying what it does. */
function Toggle({ children, note, on, onClick }: { children: ReactNode; note: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={`${MENU} ${ROW} text-bone hover:text-dim`}>
      <span>
        <span className="block">{children}</span>
        <span className="font-mono-ui mt-[2px] block pr-3 text-[10.5px] normal-case leading-[1.45] tracking-normal text-dim">{note}</span>
      </span>
      <span className="text-dim">{on ? "●" : "○"}</span>
    </button>
  );
}

function Group({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return <div className={`${first ? "" : `${RULE} mt-3 pt-3`} pb-1`}>{children}</div>;
}

/** A menu line: its name, and on the right a dim hint or, for a keyboard, its shortcut (hidden on touch). */
function Row({
  children,
  hint,
  keys,
  onClick,
  disabled,
  ...rest
}: {
  children: ReactNode;
  hint?: string;
  keys?: string;
  onClick: () => void;
  disabled?: boolean;
  "aria-pressed"?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${MENU} ${ROW} text-bone enabled:hover:text-dim disabled:cursor-default disabled:text-dim`}
      {...rest}
    >
      <span>{children}</span>
      {hint && <span className="text-dim">{hint}</span>}
      {keys && <span className="text-dim pointer-coarse:hidden">{keys}</span>}
    </button>
  );
}

function Confirm({ question, onYes, onNo }: { question: string; onYes: () => void; onNo: () => void }) {
  const choice = `${MENU} cursor-pointer text-bone transition-colors hover:text-dim`;
  return (
    <div className={`${QUIET} flex items-baseline justify-between gap-4 ${PAD}`}>
      <span className="text-bone">{question}</span>
      <span className="flex gap-5">
        <button type="button" onClick={onYes} className={choice}>
          Yes
        </button>
        <button type="button" onClick={onNo} className={choice}>
          No
        </button>
      </span>
    </div>
  );
}

/** Signing in (a passphrase on a line) or out; says so plainly when there's no server to sign in to. */
function Account({
  link,
  want,
  loadDevices,
  onSignIn,
  onSignOut,
  onSignOutEverywhere,
}: {
  link: Link;
  /** The title of a post that opens as soon as we're signed in. */
  want: string | null;
  loadDevices: () => Promise<number | null>;
  onSignIn: (passphrase: string) => Promise<string | null>;
  onSignOut: () => void;
  onSignOutEverywhere: () => Promise<string | null>;
}) {
  const [pass, setPass] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState<number | null>(null);
  const [ask, setAsk] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  // Asked to sign in for something: the cursor goes straight to the passphrase.
  useEffect(() => {
    if (want) field.current?.focus();
  }, [want]);

  useEffect(() => {
    if (link !== "in") return;
    let live = true;
    loadDevices().then((n) => live && setDevices(n));
    return () => {
      live = false;
    };
  }, [link, loadDevices]);

  if (link === "in") {
    const choice = `${MENU} cursor-pointer text-bone transition-colors hover:text-dim`;
    return (
      <>
        <div className={`${QUIET} flex items-baseline justify-between gap-4 ${PAD}`}>
          <span>Signed in{devices ? ` · ${devices} ${devices === 1 ? "device" : "devices"}` : ""}</span>
          <button type="button" onClick={onSignOut} className={choice}>
            Sign out
          </button>
        </div>
        {ask ? (
          <Confirm
            question="Sign out every device?"
            onYes={async () => {
              setAsk(false);
              setNote(await onSignOutEverywhere());
            }}
            onNo={() => setAsk(false)}
          />
        ) : (
          <Row onClick={() => setAsk(true)}>Sign out everywhere</Row>
        )}
        {note && (
          <p className={`${QUIET} pt-1`} role="status">
            {note}
          </p>
        )}
      </>
    );
  }
  const submit = async () => {
    if (!pass || busy) return;
    setBusy(true);
    setNote(await onSignIn(pass));
    setBusy(false);
    setPass("");
  };
  return (
    <form
      className="py-[6px]"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-baseline gap-4">
        <label htmlFor="ed-pass" className={`${MENU} shrink-0 text-bone`}>
          Sign in
        </label>
        <input
          ref={field}
          id="ed-pass"
          type="password"
          name="passphrase"
          autoComplete="current-password"
          placeholder="Passphrase"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          className="ed-field min-w-0 flex-1"
        />
      </div>
      <p className={`${QUIET} min-h-[1.7em] pt-1 leading-[1.7]`} role="status">
        {note ?? (want ? `Sign in to edit ${want}.` : link === "offline" ? "No server here. Saved on this device." : "")}
      </p>
    </form>
  );
}

/** The reasons a version was kept, in the words the list shows. */
const WHY: Record<string, string> = {
  save: "saved",
  publish: "published",
  restore: "before restore",
  aside: "set aside",
  overwritten: "overwritten",
  import: "imported",
};

/** The open draft's history, folded away until asked for: when, why it was kept, how long it was, and Restore. */
function Versions({
  link,
  current,
  loadVersions,
  onRestore,
}: {
  link: Link;
  current: string;
  loadVersions: () => Promise<VersionRow[] | null>;
  onRestore: (version: number) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<VersionRow[] | null>(null);
  const [asked, setAsked] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open || link !== "in") return;
    let live = true;
    loadVersions().then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [open, link, current, loadVersions]);

  const hint = link !== "in" ? "Sign in first" : open ? "Hide" : "Show";
  return (
    <Group>
      <Row onClick={() => setOpen(!open)} disabled={link !== "in"} hint={hint} aria-pressed={open}>
        Versions
      </Row>
      {open && link === "in" && (
        <ul>
          {rows?.map((v) => (
            <li key={v.id}>
              {asked === v.id ? (
                <Confirm
                  question="Restore this one?"
                  onYes={async () => {
                    setAsked(null);
                    setNote(await onRestore(v.id));
                  }}
                  onNo={() => setAsked(null)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAsked(v.id)}
                  className={`${QUIET} ${ROW} hover:text-bone`}
                  aria-label={`Restore the version from ${stamp(v.created)}`}
                >
                  <span className="min-w-0">
                    {stamp(v.created)} · {WHY[v.reason] ?? v.reason} · {v.words} {v.words === 1 ? "word" : "words"}
                  </span>
                  <span className="shrink-0 text-bone">Restore</span>
                </button>
              )}
            </li>
          ))}
          {rows && !rows.length && <li className={`${QUIET} ${PAD}`}>None yet</li>}
          {!rows && <li className={`${QUIET} ${PAD}`}>…</li>}
        </ul>
      )}
      {note && (
        <p className={`${QUIET} pt-1`} role="status">
          {note}
        </p>
      )}
    </Group>
  );
}

/** "Dec 10, 14:32". */
function stamp(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${short(today(d))}, ${hh}:${mm}`;
}
