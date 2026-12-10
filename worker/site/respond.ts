/**
 * How every public /log response leaves the Worker: the security headers and the CSP (with a hash for each inline
 * script in that exact page), a strong ETag with 304s, HEAD without a body, and the one 404 that hidden posts,
 * drafts, malformed and never-existed addresses all share. Pages are cached by generation (see index.ts); what's
 * cached here is the finished response, headers included, so a hit costs no hashing.
 */

import type { Env } from "../log/http";
import { scriptHashes } from "./fill";

/** The slice of the Workers execution context the log uses. */
export interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

/** A response before its client-facing headers: bytes, a content type, and any extras (the CSP). */
export interface Built {
  body: Uint8Array<ArrayBuffer>;
  type: string;
  extra?: Record<string, string>;
}

const encoder = new TextEncoder();

export function bytes(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

/**
 * Cloudflare Web Analytics, which Cloudflare itself adds to every page of the site: its one script and the address it
 * reports to. Nothing else from outside may run or be fetched.
 */
const BEACON_SCRIPT = "https://static.cloudflareinsights.com";
const BEACON_REPORT = "https://cloudflareinsights.com";

/** The Content-Security-Policy for an HTML page whose inline scripts hash to `hashes`. */
export function csp(hashes: readonly string[] = []): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${BEACON_SCRIPT} ${hashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${BEACON_REPORT}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
  ].join("; ");
}

/** Headers on every /log response. A non-HTML response gets the CSP too, with no scripts allowed. */
export function secure(url: URL, headers: Headers): Headers {
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("x-frame-options", "DENY");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), browsing-topics=()");
  headers.set("cross-origin-opener-policy", "same-origin");
  if (!headers.has("content-security-policy")) headers.set("content-security-policy", csp());
  if (url.protocol === "https:") headers.set("strict-transport-security", "max-age=31536000");
  return headers;
}

/** An HTML page's response parts, its CSP computed from the page as it will be sent. */
export async function htmlPage(html: string): Promise<Built> {
  return { body: bytes(html), type: "text/html; charset=utf-8", extra: { "content-security-policy": csp(await scriptHashes(html)) } };
}

/** `"` + first 16 bytes of the body's SHA-256 in hex + `"`. */
export async function etagOf(body: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  let hex = "";
  for (let i = 0; i < 16; i++) hex += d[i].toString(16).padStart(2, "0");
  return `"${hex}"`;
}

function matches(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

/** What a client gets for a finished body: always revalidate, 304 when its copy is this very body. */
export async function reply(request: Request, url: URL, built: Built, etag?: string): Promise<Response> {
  const tag = etag ?? (await etagOf(built.body));
  const headers = secure(url, new Headers({ ...built.extra, "content-type": built.type }));
  headers.set("etag", tag);
  headers.set("cache-control", "public, max-age=0, must-revalidate");
  if (matches(request.headers.get("if-none-match"), tag)) {
    headers.delete("content-type");
    return new Response(null, { status: 304, headers });
  }
  headers.set("content-length", String(built.body.byteLength));
  return new Response(request.method === "HEAD" ? null : built.body, { status: 200, headers });
}

/** Where a shell or the 404 page lives in the built site, read once per Worker instance (assets change only with a deploy). */
const assetTexts = new Map<string, Promise<string | null>>();

/** One built file as text, or null if it isn't there. `path` is an asset path (the build's extensionless pages work). */
export function assetText(env: Env, url: URL, path: string): Promise<string | null> {
  let p = assetTexts.get(path);
  if (!p) {
    p = env.ASSETS.fetch(new Request(new URL(path, url), { redirect: "manual" })).then(
      (r) => (r.status === 200 ? r.text() : null),
      () => null,
    );
    assetTexts.set(path, p);
    // A failed read must not stick for the life of the instance.
    void p.then((t) => t === null && assetTexts.delete(path));
  }
  return p;
}

let notFoundPage: Promise<Built | null> | undefined;

/** The site's own 404 page with a 404 status and its own CSP: the same bytes for every address that isn't a public page. */
export async function notFound(request: Request, env: Env, url: URL): Promise<Response> {
  notFoundPage ??= assetText(env, url, "/404").then((t) => (t ? htmlPage(t) : null));
  const page = await notFoundPage;
  if (!page) notFoundPage = undefined;
  const headers = secure(url, new Headers({ ...page?.extra, "content-type": "text/html; charset=utf-8" }));
  headers.set("cache-control", "no-store");
  const body = page ? page.body : bytes("Not found");
  return new Response(request.method === "HEAD" ? null : body, { status: 404, headers });
}

/** A failure that says nothing: no cause, no content. */
export function unavailable(request: Request, url: URL, status = 500): Response {
  const headers = secure(url, new Headers({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }));
  return new Response(request.method === "HEAD" ? null : "Something went wrong.", { status, headers });
}
