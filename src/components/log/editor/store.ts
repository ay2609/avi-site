import { docToParts } from "@/lib/log/format";

/**
 * The editor's drafts on this device. Every draft lives in localStorage as
 * `avi-log:draft:<id>`, with a small index (`avi-log:drafts`) for the menu's
 * list and `avi-log:current` for the one that was open. The editor works from
 * these alone: signed out, offline or with no API at all (sync.ts copies them
 * to the server when there is one). Storage that throws — a private window, a
 * full disk — falls back to memory, so the page still works until it closes.
 */

/** What the server knows of a published draft (`published` on its record). */
export interface Published {
  slug: string;
  date: string;
  /** The line under the title as it was published; it wins over the device's own `dek`. */
  dek?: string;
  at?: number;
  /** Taken off the blog, but the post is still the draft's: tick it again and it comes back. */
  hidden?: boolean;
}

export interface Draft {
  id: string;
  /** The whole text, `# Title` first. */
  doc: string;
  /** When it was last edited here, ms. */
  updated: number;
  /** The server's `updated` as of our last save to it (0: never). A save sends it back as `base`. */
  base: number;
  /** Edited here since the server last had it. */
  dirty: boolean;
  published: Published | null;
  /** The text as it was when last published from here, to show "edited" after. */
  pubDoc?: string;
  /** The line under the title, asked for when publishing. */
  dek?: string;
  /** A fingerprint of the text last sent up, so a save whose answer never came back isn't mistaken for another device's. */
  sent?: string;
  /** Where the caret was, so a reload comes back to the same place. */
  caret?: number;
}

/** One row of the menu's list of drafts. */
export interface Listing {
  id: string;
  title: string;
  updated: number;
  published: { slug: string; date: string; dek?: string; hidden?: boolean } | null;
  /** Published, and changed since: what's live is older than this draft. */
  edited?: boolean;
}

const DRAFT = "avi-log:draft:";
const INDEX = "avi-log:drafts";
const CURRENT = "avi-log:current";
const PREFS = "avi-log:prefs";

const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    const v = window.localStorage.getItem(key);
    if (v !== null) return v;
  } catch {}
  return memory.get(key) ?? null;
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
    memory.delete(key);
    return;
  } catch {}
  memory.set(key, value);
}

function drop(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {}
  memory.delete(key);
}

function parse<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** A short fingerprint of a text (FNV-1a and its length), enough to recognise our own earlier save. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(36)}.${text.length}`;
}

/** A fresh id: 12 url-safe characters, the shape the API wants (8–40 of A-Za-z0-9_-). */
export function newId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export function blankDraft(id = newId()): Draft {
  return { id, doc: "# ", updated: Date.now(), base: 0, dirty: false, published: null, caret: 2 };
}

/** Nothing written yet: no title, no body. Such a draft is never kept. */
export function isBlank(doc: string): boolean {
  return doc.replace(/^\s*#?\s*/, "").trim() === "";
}

export function loadDraft(id: string): Draft | null {
  return parse<Draft>(read(DRAFT + id));
}

export function saveDraft(d: Draft): void {
  write(DRAFT + d.id, JSON.stringify(d));
  const entry = listingOf(d);
  const rest = listLocal().filter((l) => l.id !== d.id);
  write(INDEX, JSON.stringify([entry, ...rest]));
}

export function removeDraft(id: string): void {
  drop(DRAFT + id);
  write(INDEX, JSON.stringify(listLocal().filter((l) => l.id !== id)));
  if (getCurrent() === id) drop(CURRENT);
}

export function listingOf(d: Draft): Listing {
  const p = d.published;
  return {
    id: d.id,
    title: docToParts(d.doc).title,
    updated: d.updated,
    published: p ? { slug: p.slug, date: p.date, ...(p.dek ? { dek: p.dek } : {}), ...(p.hidden ? { hidden: true } : {}) } : null,
    edited: isEdited(d),
  };
}

/**
 * A published draft whose text has moved on from what's live. The text at the
 * last publish or import (`pubDoc`) is the exact answer; a draft that came
 * from the server without it is judged by whether the server has saved it
 * since the publish, or it has edits waiting here.
 */
export function isEdited(d: Draft): boolean {
  const p = d.published;
  if (!p) return false;
  if (d.pubDoc !== undefined) return d.pubDoc !== d.doc;
  return d.dirty || (p.at !== undefined && d.base > p.at);
}

/** The line under the title: the published one when there is one, else what this device last typed. */
export function dekOf(d: Pick<Draft, "published" | "dek">): string {
  return d.published?.dek ?? d.dek ?? "";
}

/** The drafts on this device, newest first. */
export function listLocal(): Listing[] {
  const list = parse<Listing[]>(read(INDEX)) ?? [];
  return list.filter((l) => l && typeof l.id === "string").sort((a, b) => b.updated - a.updated);
}

/**
 * Local and server lists as one: by id, whichever was edited later. What the server says about a post (on the log,
 * hidden) wins, since hiding or showing it changes nothing in the text and so leaves `updated` alone.
 */
export function mergeListings(local: Listing[], remote: Listing[]): Listing[] {
  const byId = new Map<string, Listing>();
  for (const l of [...local, ...remote]) {
    const have = byId.get(l.id);
    if (!have || l.updated > have.updated) byId.set(l.id, l);
  }
  for (const r of remote) {
    const l = byId.get(r.id);
    if (l && l !== r) byId.set(r.id, { ...l, published: r.published });
  }
  return [...byId.values()].sort((a, b) => b.updated - a.updated);
}

export function getCurrent(): string | null {
  return read(CURRENT);
}

export function setCurrent(id: string): void {
  write(CURRENT, id);
}

/** Typewriter and focus, kept between visits. Typewriter is on to begin with, focus off. */
export interface Prefs {
  typewriter: boolean;
  focus: boolean;
}

export function loadPrefs(): Prefs {
  const saved = parse<Partial<Prefs>>(read(PREFS)) ?? {};
  return { typewriter: saved.typewriter ?? true, focus: saved.focus ?? false };
}

export function savePrefs(prefs: Prefs): void {
  write(PREFS, JSON.stringify(prefs));
}
