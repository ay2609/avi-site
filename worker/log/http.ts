/**
 * Shared pieces of the log's Worker API: the environment it runs with, the
 * little D1 and KV surfaces it uses (the real types live in
 * @cloudflare/workers-types, which this repo doesn't carry), and JSON / error
 * helpers. Every response is `no-store` — nothing here is for a cache except a
 * picture's own GET.
 */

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
}

/** Just the parts of a D1 prepared statement that the log calls. Always built with `prepare(sql).bind(...)`. */
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: { changes?: number; last_row_id?: number };
}

/** The database: one statement at a time, or several in one transaction (a failure undoes them all). */
export interface D1 {
  prepare(sql: string): D1Statement;
  batch<T = unknown>(statements: D1Statement[]): Promise<D1Result<T>[]>;
}

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Drafts, posts, versions, sessions and throttles. Optional so a deploy without it answers 503, not a crash. */
  DB?: D1;
  /** The pictures, as `media:<id>`. */
  LOG?: KV;
  LOG_PASSPHRASE?: string;
  /** HMAC key for the session cookie. */
  LOG_SECRET?: string;
  /** Hex SHA-256 of the bearer token that may read /api/log/backup; without it the backup routes answer 503. */
  LOG_BACKUP_TOKEN_SHA256?: string;
  /** The deployed version (wrangler.jsonc `version_metadata`); the public log's cache keys carry its id. */
  VERSION?: { id: string };
}

/** What a handler needs once the router has checked the bindings are there. */
export interface Ctx {
  env: Env;
  db: D1;
  kv: KV;
  request: Request;
  url: URL;
  /** The signed-in session's id; empty on the routes that don't need one (sign-in, backup). */
  session: string;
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

/** The cap on one document (a draft, a version, an aside). */
export const MAX_DOC_BYTES = 1024 * 1024;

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
