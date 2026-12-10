"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import ThemeSwitch from "@/components/ThemeSwitch";
import { formatDate, today } from "@/lib/log/format";

import { type PostRow, loadPosts } from "./posts";
import { type Listing, type Prefs, type Published, mergeListings, listLocal } from "./store";
import type { Link } from "./sync";

/**
 * The menu: what the editor keeps out of the way until asked (Esc, or the word
 * at the top right). A page of its own in the same column as the writing, in
 * the site's furniture — mono labels, dashed rules — with the text hidden
 * behind it: new, the drafts, everything already on the log (a click opens it
 * for editing), preview, publishing, the two writing modes, the theme, signing
 * in.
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
  onNew: () => void;
  onOpen: (l: Listing) => void;
  /** Opens a post that has no draft on this device; null once it's opened, else a line to show. */
  onEditPost: (slug: string, title: string) => Promise<string | null>;
  onPreview: () => void;
  onPublish: () => void;
  onUnpublish: () => Promise<void>;
  onDelete: () => Promise<void>;
  onPrefs: (next: Prefs) => void;
  onSignIn: (passphrase: string) => Promise<string | null>;
  onSignOut: () => void;
}

export default function Menu(p: MenuProps) {
  const sheet = useRef<HTMLDivElement>(null);
  const [drafts, setDrafts] = useState<Listing[]>(listLocal);
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"delete" | "unpublish" | null>(null);
  const { loadServerList, link } = p;

  // The server's drafts, again whenever we become signed in (signing in is done from this menu).
  useEffect(() => {
    let live = true;
    loadServerList().then((remote) => {
      if (live && remote) setDrafts(mergeListings(listLocal(), remote));
    });
    return () => {
      live = false;
    };
  }, [loadServerList, link]);

  // What's on the site as of the last deploy.
  useEffect(() => {
    let live = true;
    loadPosts().then((rows) => live && setPosts(rows));
    return () => {
      live = false;
    };
  }, []);

  // The page takes focus so Esc works at once, unless the passphrase field is about to.
  useEffect(() => {
    if (!p.want) sheet.current?.focus({ preventScroll: true });
  }, [p.want]);

  const edit = async (slug: string, title: string) => {
    setNote(null);
    setNote(await p.onEditPost(slug, title));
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
            {onTheLog(posts, drafts).map((r) => (
              <Item
                key={r.slug}
                title={r.title}
                date={short(r.date)}
                edited={r.draft?.edited}
                current={!!r.draft && r.draft.id === p.current}
                onClick={() => (r.draft ? p.onOpen(r.draft) : void edit(r.slug, r.title))}
              />
            ))}
            {!posts.length && !drafts.some((l) => l.published) && <li className={`${QUIET} ${PAD}`}>None yet</li>}
          </ul>
          {note && (
            <p className={`${QUIET} pt-1`} role="status">
              {note}
            </p>
          )}
        </Group>

        <Group>
          <Row onClick={p.onPublish} disabled={!p.hasTitle} hint={p.hasTitle ? undefined : "Needs a title"}>
            {p.published ? "Update…" : "Publish…"}
          </Row>
          {p.published &&
            (confirm === "unpublish" ? (
              <Confirm
                question="Take it off the log?"
                onYes={async () => {
                  setConfirm(null);
                  await p.onUnpublish();
                }}
                onNo={() => setConfirm(null)}
              />
            ) : (
              <Row onClick={() => setConfirm("unpublish")}>Unpublish</Row>
            ))}
          {confirm === "delete" ? (
            <Confirm
              question="Delete this draft?"
              onYes={async () => {
                setConfirm(null);
                await p.onDelete();
              }}
              onNo={() => setConfirm(null)}
            />
          ) : (
            <Row
              onClick={() => setConfirm("delete")}
              disabled={!!p.published}
              hint={p.published ? "Unpublish first" : undefined}
            >
              Delete
            </Row>
          )}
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
          <Account link={p.link} want={p.want} onSignIn={p.onSignIn} onSignOut={p.onSignOut} />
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
  /** Its draft, when there's one to open; without it the click reads the post back from the repo. */
  draft: Listing | null;
}

/** Every post on the site: the ones /log/posts.json lists, plus published drafts the last build doesn't have yet. */
function onTheLog(posts: PostRow[], drafts: Listing[]): LogRow[] {
  const byslug = new Map<string, Listing>();
  for (const l of drafts) if (l.published) byslug.set(l.published.slug, l);
  const rows: LogRow[] = posts.map((post) => {
    const draft = byslug.get(post.slug) ?? null;
    return { slug: post.slug, title: draft?.title || post.title, date: post.date, draft };
  });
  for (const [slug, draft] of byslug) {
    if (!posts.some((post) => post.slug === slug)) rows.push({ slug, title: draft.title || "Untitled", date: draft.published!.date, draft });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

/** A draft or a post in a list: its title as the log sets titles, then "edited" if it has unpublished changes, then its day. */
function Item({
  title,
  date,
  edited,
  current,
  onClick,
}: {
  title: string;
  date: string;
  edited?: boolean;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={current ? "true" : undefined}
        className={`flex w-full cursor-pointer items-baseline justify-between gap-5 py-[3px] text-left pointer-coarse:py-[5px] transition-colors ${
          current ? "text-bone" : "text-dim hover:text-bone"
        }`}
      >
        <span className="font-serif-ui min-w-0 truncate text-[1.3rem] leading-[1.15]">{title}</span>
        <span className={`${MENU} flex shrink-0 items-baseline gap-3 text-inherit`}>
          {edited && <span className="opacity-70">edited</span>}
          {date}
        </span>
      </button>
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
  onSignIn,
  onSignOut,
}: {
  link: Link;
  /** The title of a post that opens as soon as we're signed in. */
  want: string | null;
  onSignIn: (passphrase: string) => Promise<string | null>;
  onSignOut: () => void;
}) {
  const [pass, setPass] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  // Asked to sign in for something: the cursor goes straight to the passphrase.
  useEffect(() => {
    if (want) field.current?.focus();
  }, [want]);

  if (link === "in") {
    return (
      <div className={`${QUIET} flex items-baseline justify-between gap-4 ${PAD}`}>
        <span>Signed in</span>
        <button type="button" onClick={onSignOut} className={`${MENU} cursor-pointer text-bone transition-colors hover:text-dim`}>
          Sign out
        </button>
      </div>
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
