/**
 * The globe's guestbook, at /api/guestbook (the Worker hands these requests here before the static assets). Anyone
 * may read it and anyone may sign it: one line, and a name if they like, which become a mark on the globe at the
 * spot the visitor clicked. The spot is theirs to choose, kept to a tenth of a degree. Beside it, for the visitors
 * dashboard only and never in the public list, the signature keeps who left it: the address, and the fingerprint and
 * local id the page's visitor reading left (src/lib/visitors/collect.ts), except from the EU, EEA, UK and Switzerland.
 *
 * Signing is kept honest by small things: the Origin check, short limits, no links, a few words refused, a hidden
 * field only a robot fills, and three throttles (one per browser by its fingerprint, a looser one per address, hashed,
 * and one for everyone). One signature a person: signing leaves a cookie that says only that this browser has signed,
 * and a browser that carries it is turned away (an address is no person: a campus shares one, so it only has the
 * looser count). The owner takes a signature off through the log's API (DELETE /api/log/guestbook/<id>, with the
 * log's session; see `remove`), and
 * reads the whole book there, taken-off ones too, and puts one back (`all`, `restore`): the /visitors page's list.
 */

import { checkOrigin, countAttempt, hex, sha256 } from "../log/auth";
import { skipped } from "../visitors";
import { HttpError, ID_RE, empty, fail, json, newId, readJson, type Ctx, type D1, type Env } from "../log/http";

const MAX_NAME = 40, MAX_LINE = 140;
const MAX_LIST = 400; // the newest; the globe would be all marks past that
const MAX_BODY = 4 * 1024;
// Per browser (its fingerprint, when the page sent one) and, much looser, per address: a campus or an office shares
// one address, and the people behind it shouldn't be turned away for each other.
const PER_VISITOR = 1, PER_ADDRESS = 30, VISITOR_WINDOW_MS = 24 * 60 * 60 * 1000;
const PER_EVERYONE = 40, EVERYONE_WINDOW_MS = 60 * 60 * 1000;
const SIGNED = "guestbook", SIGNED_SECONDS = 10 * 365 * 24 * 60 * 60; // the cookie a signature leaves

type Row = { id: string; name: string; line: string; lat: number; lon: number; created: number };

const GUARD: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
};

/** Control, zero-width and direction characters: a line is one line of plain words. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
/** Anything that reads as an address to visit. */
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|net|org|io|co|ru|cn|xyz|top|info|biz|shop|site|online|app|dev|ly|me|gg|link|click)\b)/i;
/** A few words nobody signs a guestbook with. Not a filter to be proud of; the owner's Remove is the real one. */
const UNKIND = /\b(n[i1]gg(er|a)s?|f[a4]gg?(ot)?s?|k[i1]kes?|ch[i1]nks?|sp[i1]cs?|tr[a4]nn(y|ies)|r[e3]t[a4]rd(ed|s)?|r[a4]p(e|ist)s?|kys)\b/i;

/** A name or a line as it will be kept: NFC, one run of spaces between words, nothing unseen, within `max`. */
function words(value: unknown, max: number, optional = false): string {
  if (optional && value == null) return "";
  if (typeof value !== "string") throw fail(400, "bad-entry");
  const text = value
    .normalize("NFC")
    .replace(UNSEEN, " ")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1") // marks stacked on marks
    .replace(/\s+/g, " ")
    .trim();
  if (!text && optional) return "";
  if (!text) throw fail(400, "empty");
  if ([...text].length > max) throw fail(400, "too-long", { max });
  if (LINK.test(text)) throw fail(400, "no-links");
  if (UNKIND.test(text)) throw fail(400, "unkind");
  return text;
}

const round = (n: number) => Math.round(n * 10) / 10;

const entryOf = (r: Row) => ({ id: r.id, name: r.name, line: r.line, lat: r.lat, lon: r.lon, at: r.created });

/**
 * A signature's stamp code, which the globe draws its stamp from (src/lib/stamp/stamp.ts): a keyed hash of the
 * signer's fingerprint, so one visitor keeps one stamp and the fingerprint itself is never given out, or of the
 * signature's id when there is none (signed before stamps, from where visitors aren't read, or on an ignored device).
 */
async function stampOf(env: Env, fp: string, id: string): Promise<string> {
  return hex(await sha256(`stamp:${env.LOG_SECRET ?? ""}:${fp || id}`)).slice(0, 16);
}

/** GET /api/guestbook — the signatures, newest first. */
async function list(env: Env, db: D1): Promise<Response> {
  const rows = await db
    .prepare("SELECT id, name, line, lat, lon, created, fp FROM guestbook WHERE visible = 1 ORDER BY created DESC LIMIT ?")
    .bind(MAX_LIST)
    .all<Row & { fp: string }>();
  return json({ entries: await Promise.all(rows.results.map(async (r) => ({ ...entryOf(r), stamp: await stampOf(env, r.fp, r.id) }))) });
}

/** POST /api/guestbook { line, name?, lat, lon } — sign it, once. 201 with the signature as it was kept. */
async function sign(request: Request, env: Env, db: D1, url: URL): Promise<Response> {
  const body = await readJson(request, MAX_BODY);
  // The field's hidden twin: a person never sees it, so whatever fills it is thanked and forgotten.
  if (typeof body.website === "string" && body.website) return json({ entry: null }, 201);
  if (/(?:^|;\s*)guestbook=1(?:;|$)/.test(request.headers.get("cookie") ?? "")) throw fail(409, "signed");
  const line = words(body.line, MAX_LINE), name = words(body.name, MAX_NAME, true);
  const lat = body.lat, lon = body.lon;
  if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) {
    throw fail(400, "no-place");
  }

  // Who is signing: the page's fingerprint and local id (also kept for the visitors dashboard), and the address.
  const fp = typeof body.fp === "string" && /^[0-9a-f]{28}$/.test(body.fp) ? body.fp : "";
  const lsid = typeof body.lsid === "string" && /^[0-9a-f-]{36}$/.test(body.lsid) ? body.lsid : "";
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const who = hex(await sha256(`guestbook:${env.LOG_SECRET ?? ""}:${ip}`)).slice(0, 32);
  if (fp) {
    const browser = await countAttempt(db, `guestbook:fp:${fp}`, VISITOR_WINDOW_MS);
    if (browser.count > PER_VISITOR) throw tooMany(browser.until);
  }
  const here = await countAttempt(db, `guestbook:${who}`, VISITOR_WINDOW_MS);
  if (here.count > PER_ADDRESS) throw tooMany(here.until);
  const all = await countAttempt(db, "guestbook:all", EVERYONE_WINDOW_MS);
  if (all.count > PER_EVERYONE) throw tooMany(all.until);

  const row: Row = { id: newId(), name, line, lat: round(lat), lon: round(lon), created: Date.now() };
  // Who signed is kept only where the visitors' readings are (worker/visitors/: not the EU, EEA, UK or Switzerland).
  const keep = !skipped(request);
  await db
    .prepare("INSERT INTO guestbook (id, name, line, lat, lon, visible, created, fp, lsid, ip) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)")
    .bind(row.id, row.name, row.line, row.lat, row.lon, row.created, keep ? fp : "", keep ? lsid : "", keep ? ip : "")
    .run();
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  const cookie = `${SIGNED}=1; Path=/api/guestbook; Max-Age=${SIGNED_SECONDS}; HttpOnly; SameSite=Strict${local ? "" : "; Secure"}`;
  const stamp = await stampOf(env, keep ? fp : "", row.id);
  return json({ entry: { ...entryOf(row), stamp } }, 201, { "set-cookie": cookie });
}

function tooMany(until: number): HttpError {
  return fail(429, "too-many", { retryAfter: Math.max(1, Math.ceil((until - Date.now()) / 1000)) });
}

/** DELETE /api/log/guestbook/<id> (the log's router, signed in) — the owner takes a signature off the globe. */
export async function remove({ db }: Ctx, [id]: string[]): Promise<Response> {
  if (!ID_RE.test(id)) throw fail(404, "not-found");
  const done = await db.prepare("UPDATE guestbook SET visible = 0 WHERE id = ? AND visible = 1").bind(id).run();
  if (!done.meta.changes) throw fail(404, "not-found");
  return empty();
}

/**
 * GET /api/log/guestbook (signed in) — every signature, the ones taken off too, newest first, each with the visitor who
 * left it: the fingerprint it was signed with (`sure`), or else the visitor whose visit from the same address came
 * closest in time, within an hour either side (a guess: an address can be shared).
 */
export async function all({ db }: Ctx): Promise<Response> {
  const rows = await db
    .prepare(
      `SELECT id, name, line, lat, lon, visible, created, fp != '' AS sure,
         COALESCE(NULLIF(fp, ''), (SELECT v.fp FROM visits v WHERE guestbook.ip != '' AND v.ip = guestbook.ip
           AND v.at BETWEEN guestbook.created - 3600000 AND guestbook.created + 3600000
           ORDER BY ABS(v.at - guestbook.created) LIMIT 1), '') AS visitor
       FROM guestbook ORDER BY created DESC LIMIT 1000`,
    )
    .all<Row & { visible: number; sure: number; visitor: string }>();
  return json({
    entries: rows.results.map((r) => ({ ...entryOf(r), visible: r.visible === 1, visitor: r.visitor, sure: r.sure === 1 })),
  });
}

/** POST /api/log/guestbook/<id>/restore (signed in) — a signature taken off goes back on the globe. */
export async function restore({ db }: Ctx, [id]: string[]): Promise<Response> {
  if (!ID_RE.test(id)) throw fail(404, "not-found");
  const done = await db.prepare("UPDATE guestbook SET visible = 1 WHERE id = ? AND visible = 0").bind(id).run();
  if (!done.meta.changes) throw fail(404, "not-found");
  return empty();
}

export async function handleGuestbook(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let res: Response;
  try {
    if (!env.DB) throw fail(503, "not-configured");
    if (url.pathname !== "/api/guestbook") throw fail(404, "not-found");
    checkOrigin(request, url);
    if (request.method === "GET") res = await list(env, env.DB);
    else if (request.method === "POST") res = await sign(request, env, env.DB, url);
    else throw fail(405, "method-not-allowed");
  } catch (e) {
    if (e instanceof HttpError) {
      const retry: Record<string, string> = e.status === 429 ? { "retry-after": String(e.body.retryAfter ?? 900) } : {};
      res = json(e.body, e.status, retry);
    } else {
      console.error("guestbook api:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
      res = json({ error: "server" }, 500);
    }
  }
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(GUARD)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}
