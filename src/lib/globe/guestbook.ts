/**
 * The globe's guestbook, on the reader's side: the signatures (GET /api/guestbook, worker/guestbook/), the signing,
 * and which one is pointed at. The globe is all there is of it (engine.ts, marks.ts): a click sets a mark, a line is
 * typed at it, and the marks read themselves out as the globe turns. One signature a person: a browser that has
 * signed sets no more marks (the Worker holds it to that with a cookie). Where there is no API (a static preview,
 * `next dev`) it stays "off" and a click sets nothing.
 */

export type Signature = {
  id: string;
  /** May be empty: a line alone is a signature. */
  name: string;
  line: string;
  lat: number;
  lon: number;
  /** When it was signed, ms. */
  at: number;
  /** The code its signer's stamp is drawn from (src/lib/stamp/stamp.ts); empty from an older Worker. */
  stamp: string;
  /** Signed from this browser. */
  mine: boolean;
  /** Its turn among the signatures on the same spot: 0 stands on it, the rest spiral out from it. */
  turn: number;
};

export type Guestbook = {
  status: "idle" | "loading" | "ready" | "off";
  /** Newest first. */
  entries: Signature[];
  /** The one pointed at (or just signed), which the globe reads out and holds still for. */
  active: string | null;
};

const API = "/api/guestbook";
const MINE = "guestbook:mine";

let state: Guestbook = { status: "idle", entries: [], active: null };
const subs = new Set<() => void>();
const set = (next: Partial<Guestbook>) => {
  state = { ...state, ...next };
  subs.forEach((fn) => fn());
};

export const getGuestbook = () => state;
export function onGuestbook(fn: () => void) {
  subs.add(fn);
  return () => void subs.delete(fn);
}

function mine(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(MINE) ?? "[]");
    return Array.isArray(ids) ? ids.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** Whether this browser has signed already: one signature a person. */
export const hasSigned = () => mine().length > 0;
const remember = (id: string) => {
  try {
    localStorage.setItem(MINE, JSON.stringify([...mine(), id].slice(-20)));
  } catch {}
};

type Raw = Omit<Signature, "mine" | "turn">;
const isRaw = (e: unknown): e is Raw => {
  const r = e as Raw;
  return !!r && typeof r.id === "string" && typeof r.name === "string" && typeof r.line === "string" &&
    Number.isFinite(r.lat) && Number.isFinite(r.lon) && Number.isFinite(r.at);
};

/** Newest first, each with its turn at its spot (counted from the oldest, so a mark never moves once made). */
function arrange(raw: Raw[]): Signature[] {
  const own = new Set(mine()), seen = new Map<string, number>();
  const out = [...raw]
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
    .map((e) => {
      const key = `${e.lat.toFixed(1)},${e.lon.toFixed(1)}`, turn = seen.get(key) ?? 0;
      seen.set(key, turn + 1);
      return { ...e, stamp: typeof e.stamp === "string" ? e.stamp : "", mine: own.has(e.id), turn };
    });
  return out.reverse();
}

/** Fetch the book, once: the first time the globe is opened. */
export async function loadGuestbook() {
  if (state.status !== "idle") return;
  set({ status: "loading" });
  try {
    const res = await fetch(API, { headers: { accept: "application/json" } });
    const body = res.ok && res.headers.get("content-type")?.includes("json") ? await res.json() : null;
    if (!body || !Array.isArray(body.entries)) throw new Error("no guestbook");
    set({ status: "ready", entries: arrange(body.entries.filter(isRaw)) });
  } catch {
    set({ status: "off" });
  }
}

/** Why a signature was turned away, in a few words. */
const REASONS: Record<string, string> = {
  empty: "A line, please",
  "too-long": "A little shorter, please",
  "no-links": "No links, please",
  unkind: "Kinder words, please",
  "too-many": "That's enough for today. Thank you",
  signed: "You've signed already. Thank you",
};
const FAILED = "That didn't go through";

/** Which visitor is signing: the fingerprint and local id the visitor reading left (src/lib/visitors/collect.ts). */
function visitor(): { fp: string; lsid: string } {
  try {
    return { fp: sessionStorage.getItem("avi:v-fp") ?? "", lsid: localStorage.getItem("avi:v-id") ?? "" };
  } catch {
    return { fp: "", lsid: "" };
  }
}

/** Sign it at a spot. Resolves to null when it's on the globe, or to the reason it isn't. */
export async function signGuestbook(line: string, name: string, lat: number, lon: number, website = ""): Promise<string | null> {
  try {
    const res = await fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ line, name, lat, lon, website, ...visitor() }),
    });
    const body = await res.json().catch(() => null);
    if (body?.error === "signed") remember("signed"); // the Worker knows this browser, though its own note was lost
    if (!res.ok) return REASONS[body?.error] ?? FAILED;
    const entry = body?.entry;
    if (!isRaw(entry)) return null;
    remember(entry.id);
    set({ entries: arrange([entry, ...state.entries.filter((e) => e.id !== entry.id)]), active: entry.id });
    return null;
  } catch {
    return FAILED;
  }
}

/** Point at a signature (or at none). */
export function lookAt(id: string | null) {
  if (id !== state.active) set({ active: id });
}

/** The owner's way to take one off (the log's session; anyone else gets a 401 and nothing happens). */
export async function removeSignature(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/log/guestbook/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin" });
    if (!res.ok) return false;
    set({ entries: arrange(state.entries.filter((e) => e.id !== id)), active: null });
    return true;
  } catch {
    return false;
  }
}

/** Whether this browser holds the owner's session. */
export async function isOwner(): Promise<boolean> {
  try {
    return (await fetch("/api/log/session", { credentials: "same-origin" })).ok;
  } catch {
    return false;
  }
}

/** The spiral a spot's signatures stand on, in CSS px from the spot: a seed head, 6 px between neighbours. */
export function turnOffset(turn: number, out: { x: number; y: number }) {
  const r = 6 * Math.sqrt(turn), a = turn * 2.399963;
  out.x = r * Math.cos(a);
  out.y = r * Math.sin(a);
  return out;
}
