/**
 * The log's sign-in: one passphrase, one cookie. `log_session` is
 * `<expiry>.<hmac>` — the expiry in Unix seconds and an HMAC-SHA256 of it under
 * LOG_SECRET — so nothing is stored for a session and signing out is just
 * clearing the cookie. Comparisons are constant-time. Failed logins are counted
 * per address in KV (5 per 15 minutes) and across all addresses (50 an hour). Requests that change anything must also
 * carry an Origin equal to the request's own, so a page on another site can't
 * drive the API with the cookie (SameSite=Strict already refuses to send it).
 */

import { empty, fail, readJson, type Ctx } from "./http";

const COOKIE = "log_session";
const COOKIE_PATH = "/api/log";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_SECONDS = 15 * 60;
/** Across every address at once, so guessing from many machines meets a wall too. */
const MAX_FAILURES_ALL = 50;
const ALL_WINDOW_SECONDS = 60 * 60;
const ALL = "throttle:all";

const enc = new TextEncoder();

/** Equal-length byte strings compared without stopping at the first difference. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

/** Two texts of any length compared in constant time, by comparing their digests. */
async function sameText(a: string, b: string): Promise<boolean> {
  return sameBytes(await sha256(a), await sha256(b));
}

async function hmac(secret: string, text: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sessionToken(secret: string, now = Date.now()): Promise<string> {
  const expiry = String(Math.floor(now / 1000) + SESSION_SECONDS);
  return `${expiry}.${hex(await hmac(secret, expiry))}`;
}

export async function hasSession(request: Request, secret: string): Promise<boolean> {
  const jar = request.headers.get("cookie") ?? "";
  const raw = jar
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const m = raw && /^(\d{1,12})\.([0-9a-f]{64})$/.exec(raw);
  if (!m) return false;
  const ok = sameBytes(await hmac(secret, m[1]), hexToBytes(m[2]));
  return ok && Number(m[1]) * 1000 > Date.now();
}

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Over http on this machine the cookie can't be Secure, or the browser would drop it. */
function isLocal(url: URL): boolean {
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

function cookieHeader(value: string, maxAge: number, url: URL): string {
  const secure = isLocal(url) ? "" : "; Secure";
  return `${COOKIE}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

/**
 * 403 unless a request that changes something comes from the API's own host. The host, not the whole
 * origin: behind an HTTPS proxy (a local preview over `tailscale serve`) the Worker sees plain http.
 */
export function checkOrigin(request: Request, url: URL): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  let host = "";
  try {
    if (origin) host = new URL(origin).host;
  } catch {}
  if (!host || host !== url.host) throw fail(403, "bad-origin");
}

/** POST /api/log/session — the passphrase for a cookie. */
export async function signIn({ env, kv, request, url }: Ctx): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const counter = `throttle:${hex((await sha256(ip)).subarray(0, 8))}`;
  const failures = Number((await kv.get(counter)) ?? 0);
  if (failures >= MAX_FAILURES) {
    throw fail(429, "too-many-attempts", { retryAfter: FAILURE_WINDOW_SECONDS });
  }
  const everyone = Number((await kv.get(ALL)) ?? 0);
  if (everyone >= MAX_FAILURES_ALL) throw fail(429, "too-many-attempts", { retryAfter: ALL_WINDOW_SECONDS });
  const body = await readJson(request, 1024);
  const given = typeof body.passphrase === "string" ? body.passphrase : "";
  // Compared even when empty, so the time taken never tells a guess from a blank.
  const right = await sameText(given, env.LOG_PASSPHRASE!);
  if (!right || !given) {
    await kv.put(counter, String(failures + 1), { expirationTtl: FAILURE_WINDOW_SECONDS });
    await kv.put(ALL, String(everyone + 1), { expirationTtl: ALL_WINDOW_SECONDS });
    throw fail(401, "wrong-passphrase");
  }
  if (failures) await kv.delete(counter);
  const token = await sessionToken(env.LOG_SECRET!);
  return empty(204, { "set-cookie": cookieHeader(token, SESSION_SECONDS, url) });
}

/** DELETE /api/log/session */
export function signOut({ url }: Ctx): Response {
  return empty(204, { "set-cookie": cookieHeader("", 0, url) });
}
