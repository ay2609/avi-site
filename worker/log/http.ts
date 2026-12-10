/**
 * Shared pieces of the log's Worker API: the environment it runs with, the
 * little KV surface it uses (the real type lives in @cloudflare/workers-types,
 * which this repo doesn't carry), and JSON / error helpers. Every response is
 * `no-store` — nothing here is for a cache except a picture's own GET.
 */

export interface KVListKey<M> {
  name: string;
  metadata?: M | null;
}

/** Just the parts of a Workers KV namespace that the log calls. */
export interface KV {
  get(key: string): Promise<string | null>;
  getWithMetadata<M>(
    key: string,
    type: "arrayBuffer",
  ): Promise<{ value: ArrayBuffer | null; metadata: M | null }>;
  put(
    key: string,
    value: string | ArrayBuffer,
    options?: { expirationTtl?: number; metadata?: unknown },
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list<M>(options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ keys: KVListKey<M>[]; list_complete: boolean; cursor?: string }>;
}

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Drafts, pictures and the login throttle. Optional so a deploy without it answers 503, not a crash. */
  LOG?: KV;
  LOG_PASSPHRASE?: string;
  /** HMAC key for the session cookie. */
  LOG_SECRET?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  /** `https://api.github.com`, or a local mock. */
  GITHUB_API?: string;
}

/** What a handler needs once the router has checked the bindings are there. */
export interface Ctx {
  env: Env;
  kv: KV;
  request: Request;
  url: URL;
}

/** A failure that already knows its status and its JSON body. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.error ?? status));
  }
}

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function empty(status = 204, headers: HeadersInit = {}): Response {
  return new Response(null, { status, headers: { "cache-control": "no-store", ...headers } });
}

export function fail(status: number, error: string, extra: Record<string, unknown> = {}): HttpError {
  return new HttpError(status, { error, ...extra });
}

/** Ids for drafts and pictures: 12+ url-safe characters. */
export const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A fresh random id, drawn without modulo bias (252 is the largest multiple of 36 under 256). */
export function newId(length = 14): string {
  let out = "";
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < 252 && out.length < length) out += ALPHABET[b % 36];
    }
  }
  return out;
}

/** The request's bytes, refusing (413) once they pass `max` — before buffering them all when it can tell. */
export async function readBytes(request: Request, max: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length"));
  if (declared > max) throw fail(413, "too-large", { max });
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      throw fail(413, "too-large", { max });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The request's JSON object (400 if it isn't one), read within `max` bytes. */
export async function readJson(request: Request, max: number): Promise<Record<string, unknown>> {
  const bytes = await readBytes(request, max);
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {}
  throw fail(400, "bad-json");
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text.replace(/\s+/g, ""));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
