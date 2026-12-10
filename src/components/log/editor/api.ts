import type { Listing, Published } from "./store";

/**
 * The editor's side of the Worker's API (`/api/log/*`). Every call comes back
 * as a result, never a throw: `ok`, or a `kind` saying why not. `offline`
 * means there's no API to talk to — the network is down, or (under `next dev`,
 * on a static host) the path answers with a page, not JSON — and the editor
 * then carries on from this device alone.
 */

const BASE = "/api/log";

export type FailKind = "offline" | "signed-out" | "conflict" | "rate" | "forbidden" | "too-big" | "type" | "bad" | "server";

export type Res<T> =
  | { ok: true; data: T }
  | { ok: false; kind: FailKind; status: number; error?: string; detail?: string; draft?: ServerDraft };

export interface ServerDraft {
  id: string;
  doc: string;
  updated: number;
  published: Published | null;
}

async function call<T>(method: string, path: string, body?: BodyInit, headers?: Record<string, string>): Promise<Res<T>> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, body, headers, credentials: "same-origin", cache: "no-store" });
  } catch {
    return { ok: false, kind: "offline", status: 0 };
  }
  const json = (res.headers.get("content-type") ?? "").includes("json");
  // A path with no API behind it answers with a page (a 404, or the app's own HTML): that's "no API", not an error.
  if (!json && res.status !== 204 && (res.status === 404 || res.ok)) return { ok: false, kind: "offline", status: res.status };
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
    : res.status >= 500 ? "server"
    : "bad";
  return { ok: false, kind, status: res.status, error: fields.error, detail: fields.detail, draft: fields.draft };
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export const api = {
  /** Whether a session cookie is good: `ok` signed in, `signed-out` the API is there but nobody is, `offline` no API. */
  session: () => call<{ ok: true }>("GET", "/session"),
  signIn: (passphrase: string) => call<void>("POST", "/session", JSON.stringify({ passphrase }), JSON_HEADERS),
  signOut: () => call<void>("DELETE", "/session"),

  drafts: () => call<Listing[]>("GET", "/drafts"),
  draft: (id: string) => call<ServerDraft>("GET", `/drafts/${id}`),
  /** Saves a draft; `base` is the server's `updated` we last saw (0 for a new one). A 409 carries theirs as `draft`. */
  save: (id: string, doc: string, base: number, force = false) =>
    call<{ updated: number }>("PUT", `/drafts/${id}`, JSON.stringify(force ? { doc, base, force } : { doc, base }), JSON_HEADERS),
  remove: (id: string) => call<void>("DELETE", `/drafts/${id}`),
  /** The draft of a post that's already on the site: its existing one, or a new one read from the repo. */
  importPost: (slug: string) => call<{ draft: ServerDraft }>("POST", `/import/${slug}`),

  /** Uploads a picture (already resized); the answer's `url` is what the Markdown points at. */
  media: (blob: Blob) => call<{ id: string; ext: string; url: string }>("POST", "/media", blob, { "Content-Type": blob.type }),

  publish: (id: string, post: { slug: string; date: string; dek?: string }) =>
    call<{ commit: string; url: string }>("POST", `/publish/${id}`, JSON.stringify(post), JSON_HEADERS),
  unpublish: (id: string) => call<{ commit: string }>("POST", `/unpublish/${id}`),
  /** Where a commit's build is: pending, building, live or failed. */
  deploy: (sha: string) => call<{ state: "pending" | "building" | "live" | "failed"; url?: string }>("GET", `/deploy/${sha}`),
};
