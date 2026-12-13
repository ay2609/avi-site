import type { Listing, Published } from "./store";

/**
 * The editor's side of the Worker's API (`/api/log/*`). Every call comes back
 * as a result, never a throw: `ok`, or a `kind` saying why not. `offline`
 * means there's no API to talk to — the network is down, or (under `next dev`,
 * on a static host) the path answers with a page, not JSON — and the editor
 * then carries on from this device alone.
 */

const BASE = "/api/log";

export type FailKind = "offline" | "signed-out" | "conflict" | "rate" | "forbidden" | "too-big" | "type" | "bad" | "server" | "unprocessable";

export type Res<T> =
  | { ok: true; data: T }
  | { ok: false; kind: FailKind; status: number; error?: string; detail?: string; draft?: ServerDraft };

export interface ServerDraft {
  id: string;
  doc: string;
  updated: number;
  published: Published | null;
}

export async function call<T>(
  method: string,
  path: string,
  body?: BodyInit,
  headers?: Record<string, string>,
  keepalive = false,
): Promise<Res<T>> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, body, headers, credentials: "same-origin", cache: "no-store", keepalive });
  } catch {
    return { ok: false, kind: "offline", status: 0 };
  }
  const json = (res.headers.get("content-type") ?? "").includes("json");
  // A path with no API behind it answers with a page (a 404, or the app's own HTML): that's "no API", not an error.
  if (!json && res.status !== 204 && res.status !== 201 && (res.status === 404 || res.ok)) return { ok: false, kind: "offline", status: res.status };
  let data: unknown = undefined;
  if (json) {
    try {
      data = await res.json();
    } catch {}
  }
  if (res.ok) return { ok: true, data: data as T };
  const fields = (data && typeof data === "object" ? data : {}) as { error?: string; detail?: string; draft?: ServerDraft };
  const kind: FailKind =
    res.status === 401 ? "signed-out"
    : res.status === 409 ? "conflict"
    : res.status === 429 ? "rate"
    : res.status === 403 ? "forbidden"
    : res.status === 413 ? "too-big"
    : res.status === 415 ? "type"
    : res.status === 422 ? "unprocessable"
    : res.status >= 500 ? "server"
    : "bad";
  return { ok: false, kind, status: res.status, error: fields.error, detail: fields.detail, draft: fields.draft };
}

export const JSON_HEADERS = { "Content-Type": "application/json" };

/** A keepalive request may carry about 64 KB in all; a save under this much goes that way so it survives the page. */
export const KEEPALIVE_MAX = 60 * 1024;

/** One line of a draft's history: when, why it was kept, and how much was written then. */
export interface VersionRow {
  id: number;
  created: number;
  reason: "save" | "publish" | "restore" | "aside" | "overwritten" | "import" | string;
  title: string;
  words: number;
}

/** Everything the server holds, as `GET /export` answers (the zip's `log.json`). */
export interface Everything {
  exported: number;
  drafts: { id: string; doc: string; updated: number; created: number }[];
  posts: {
    draft_id: string;
    slug: string;
    title: string;
    date: string;
    dek: string;
    body: string;
    visible: number;
  }[];
  versions: { id: number; draft_id: string; doc: string; created: number; reason: string }[];
  media: { id: string; ext: string; type: string; bytes: number; created: number }[];
}

export const api = {
  /** Whether a session cookie is good: `ok` signed in (with how many devices are), `signed-out`, or `offline` no API. */
  session: () => call<{ ok: true; devices?: number }>("GET", "/session"),
  signIn: (passphrase: string) => call<void>("POST", "/session", JSON.stringify({ passphrase }), JSON_HEADERS),
  signOut: () => call<void>("DELETE", "/session"),
  /** Ends every session, this one too. */
  signOutEverywhere: () => call<void>("DELETE", "/sessions"),

  drafts: () => call<Listing[]>("GET", "/drafts"),
  draft: (id: string) => call<ServerDraft>("GET", `/drafts/${id}`),
  /** Saves a draft; `base` is the server's `updated` we last saw (0 for a new one). A 409 carries theirs as `draft`. */
  save: (id: string, doc: string, base: number, force = false) => {
    const body = JSON.stringify(force ? { doc, base, force } : { doc, base });
    return call<{ updated: number }>("PUT", `/drafts/${id}`, body, JSON_HEADERS, small(body));
  },
  remove: (id: string) => call<void>("DELETE", `/drafts/${id}`),

  versions: (id: string) => call<VersionRow[]>("GET", `/drafts/${id}/versions`),
  /** Keeps a text aside in the draft's history, before another device's text takes its place on screen. */
  aside: (id: string, doc: string) =>
    call<void>("POST", `/drafts/${id}/versions`, JSON.stringify({ doc }), JSON_HEADERS),
  /** Puts an old version back as the draft's text (the current one is kept as a version first). */
  restore: (id: string, version: number) => call<{ draft: ServerDraft }>("POST", `/drafts/${id}/restore/${version}`),

  /** Uploads a picture (already resized); the answer's `url` is what the Markdown points at. */
  media: (blob: Blob) => call<{ id: string; ext: string; url: string }>("POST", "/media", blob, { "Content-Type": blob.type }),

  /** Puts the draft on the log; it's live as the call returns. */
  publish: (id: string, post: { slug: string; date: string; dek?: string }) =>
    call<{ url: string; published: Published }>("POST", `/publish/${id}`, JSON.stringify(post), JSON_HEADERS),
  /** Hides a published post (the draft keeps it) or shows it again; instant either way. */
  visibility: (id: string, visible: boolean) =>
    call<{ published: Published }>("POST", `/visibility/${id}`, JSON.stringify({ visible }), JSON_HEADERS),

  everything: () => call<Everything>("GET", "/export"),
};

function small(body: string): boolean {
  return new TextEncoder().encode(body).length < KEEPALIVE_MAX;
}
