/**
 * The log's sign-in: one passphrase, one cookie. `log_session` is
 * `<id>.<hmac>` — a random session id and an HMAC-SHA256 of it under
 * LOG_SECRET. The HMAC stops a guessed or forged cookie before the database is
 * asked; the id must then also be a live row in `sessions`, so signing out
 * deletes the row (and "sign out everywhere" deletes them all) and the cookie
 * is dead at once, whatever its expiry. Comparisons are constant-time. Failed
 * logins are counted in D1's `throttle` table with one atomic upsert each, per
 * address (5 per 15 minutes) and across all addresses (50 an hour). Requests
 * that change anything must also carry an Origin equal to the request's own, so
 * a page on another site can't drive the API with the cookie (SameSite=Strict
 * already refuses to send it). The backup routes never take the cookie: they
 * take a bearer token whose SHA-256 is LOG_BACKUP_TOKEN_SHA256, and nothing
 * else ever takes that token.
 */

import { empty, fail, json, newId, readJson, type Ctx, type D1, type Env } from "./http";

const COOKIE = "log_session";
const COOKIE_PATH = "/api/log";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
/** Across every address at once, so guessing from many machines meets a wall too. */
const MAX_FAILURES_ALL = 50;
const ALL_WINDOW_MS = 60 * 60 * 1000;
const ALL = "all";
const BACKUP = "backup";
/** A session's `seen` is refreshed at most this often, so reading the log doesn't write to the database. */
const SEEN_EVERY_MS = 60 * 60 * 1000;

const enc = new TextEncoder();

/** Equal-length byte strings compared without stopping at the first difference. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function sha256(text: string): Promise<Uint8Array> {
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

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** The cookie value for a session id: `<id>.<hex hmac>`. */
export async function sessionToken(secret: string, id: string): Promise<string> {
  return `${id}.${hex(await hmac(secret, id))}`;
}

/** The request's session id when its cookie is genuine and the session is live in D1, else null. */
export async function findSession(request: Request, db: D1, secret: string): Promise<string | null> {
  const jar = request.headers.get("cookie") ?? "";
  const raw = jar
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const m = raw && /^([a-z0-9]{24})\.([0-9a-f]{64})$/.exec(raw);
  if (!m) return null;
  if (!sameBytes(await hmac(secret, m[1]), hexToBytes(m[2]))) return null;
  const now = Date.now();
  const row = await db
    .prepare("SELECT seen FROM sessions WHERE id = ? AND expires > ?")
    .bind(m[1], now)
    .first<{ seen: number }>();
  if (!row) return null;
  if (now - row.seen > SEEN_EVERY_MS) {
    await db.prepare("UPDATE sessions SET seen = ? WHERE id = ?").bind(now, m[1]).run();
  }
  return m[1];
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

/**
 * Counts one attempt against `key` in one atomic statement and says how many the current window holds and when it
 * ends. A window that has run out starts again at 1. Two requests at once can't both read the old count.
 */
export async function countAttempt(db: D1, key: string, windowMs: number): Promise<{ count: number; until: number }> {
  const now = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO throttle (key, count, until) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN until <= ?3 THEN 1 ELSE count + 1 END,
         until = CASE WHEN until <= ?3 THEN ?2 ELSE until END
       RETURNING count, until`,
    )
    .bind(key, now + windowMs, now)
    .first<{ count: number; until: number }>();
  return row ?? { count: 1, until: now + windowMs };
}

function tooMany(until: number): never {
  throw fail(429, "too-many-attempts", { retryAfter: Math.max(1, Math.ceil((until - Date.now()) / 1000)) });
}

/** POST /api/log/session — the passphrase for a cookie. */
export async function signIn({ env, db, request, url }: Ctx): Promise<Response> {
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const mine = `ip:${hex((await sha256(ip)).subarray(0, 8))}`;
  // Every attempt is counted before the passphrase is looked at, and a right one gives its count back below, so
  // what's left is the failures. An address that is already over its limit never touches the overall count.
  const here = await countAttempt(db, mine, FAILURE_WINDOW_MS);
  if (here.count > MAX_FAILURES) tooMany(here.until);
  const everyone = await countAttempt(db, ALL, ALL_WINDOW_MS);
  if (everyone.count > MAX_FAILURES_ALL) tooMany(everyone.until);

  const body = await readJson(request, 1024);
  const given = typeof body.passphrase === "string" ? body.passphrase : "";
  // Compared even when empty, so the time taken never tells a guess from a blank.
  const right = await sameText(given, env.LOG_PASSPHRASE!);
  if (!right || !given) throw fail(401, "wrong-passphrase");

  const now = Date.now();
  const id = newId(24);
  await db.batch([
    db.prepare("DELETE FROM throttle WHERE key = ?").bind(mine),
    db.prepare("UPDATE throttle SET count = MAX(count - 1, 0) WHERE key = ?").bind(ALL),
    db.prepare("INSERT INTO sessions (id, created, expires, seen) VALUES (?, ?, ?, ?)")
      .bind(id, now, now + SESSION_SECONDS * 1000, now),
    db.prepare("DELETE FROM sessions WHERE expires <= ?").bind(now),
    db.prepare("DELETE FROM throttle WHERE until <= ?").bind(now),
  ]);
  const token = await sessionToken(env.LOG_SECRET!, id);
  return empty(204, { "set-cookie": cookieHeader(token, SESSION_SECONDS, url) });
}

/** GET /api/log/session — signed in (the router has checked), and on how many devices. */
export async function status({ db }: Ctx): Promise<Response> {
  const live = await db
    .prepare("SELECT COUNT(*) AS n FROM sessions WHERE expires > ?")
    .bind(Date.now())
    .first<{ n: number }>();
  return json({ ok: true, devices: live?.n ?? 0 });
}

/** DELETE /api/log/session — this device only. */
export async function signOut({ db, session, url }: Ctx): Promise<Response> {
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(session).run();
  return empty(204, { "set-cookie": cookieHeader("", 0, url) });
}

/** DELETE /api/log/sessions — every device, this one included. */
export async function signOutEverywhere({ db, url }: Ctx): Promise<Response> {
  await db.prepare("DELETE FROM sessions").run();
  return empty(204, { "set-cookie": cookieHeader("", 0, url) });
}

/**
 * The backup routes' only way in: `Authorization: Bearer <token>` whose SHA-256 equals LOG_BACKUP_TOKEN_SHA256,
 * compared in constant time. A wrong or missing token is a 401 counted on a wall of its own (50 an hour, then
 * 429), apart from sign-in's; the right token is never throttled.
 */
export async function checkBackupToken(request: Request, env: Env, db: D1): Promise<void> {
  const want = env.LOG_BACKUP_TOKEN_SHA256 ?? "";
  if (!/^[0-9a-f]{64}$/.test(want)) throw fail(503, "not-configured");
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer ([\x21-\x7e]{1,512})$/.exec(header);
  const given = m ? await sha256(m[1]) : await sha256("");
  if (m && sameBytes(given, hexToBytes(want))) return;
  // Its own wall, so guessing at the backup can never lock the owner out of signing in.
  const tries = await countAttempt(db, BACKUP, ALL_WINDOW_MS);
  if (tries.count > MAX_FAILURES_ALL) tooMany(tries.until);
  throw fail(401, "signed-out");
}
