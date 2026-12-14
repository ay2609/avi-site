/**
 * Visitors: POST /api/v takes one reading from the page (src/lib/visitors/collect.ts), adds what only the Worker can
 * see — the address, Cloudflare's place and network facts, the TLS handshake's digests, the request headers — and
 * keeps it in D1 (migrations/0003_visitors.sql), one row per fingerprint plus one row per visit (a page load after 30
 * minutes without one). Bots are turned away twice: the page only sends after a real interaction and drops obvious
 * automation, and here a bot user agent, Cloudflare's verified-bot flag, a foreign Origin or a cross-site fetch get a
 * bare 204 and nothing is written. Each address may send 30 readings an hour.
 *
 * Nobody in the EU, the wider EEA, the UK or Switzerland is read or kept: there, reading a device to fingerprint it
 * needs consent first, and the site doesn't ask. GET /api/v answers { collect: false } for them, so the page doesn't
 * even take the reading, and a reading that arrives anyway is dropped (`skipped`, by Cloudflare's country).
 *
 * GET /visitors is the dashboard's page; its data comes from /api/log/visitors (worker/log/), behind the log's
 * sign-in, so this file never reads the table back to anyone.
 */

import { hex, sha256 } from "../log/auth";
import { HttpError, empty, fail, json, readJson, type D1, type Env } from "../log/http";
import { DASHBOARD_HTML } from "./dashboard";

const VISIT_GAP_MS = 30 * 60 * 1000;
const MAX_BODY = 96 * 1024;
const PER_HOUR = 30;
const FP_RE = /^[0-9a-f]{28}$/;
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|puppeteer|playwright|phantom|selenium|python|curl|wget|httpclient|preview/i;

/** The parts of `request.cf` worth keeping (Cloudflare fills them in; locally most are missing). */
const CF_KEYS = [
  "country", "region", "regionCode", "city", "postalCode", "metroCode", "continent", "latitude", "longitude",
  "timezone", "isEUCountry", "asn", "asOrganization", "colo", "httpProtocol", "tlsVersion", "tlsCipher",
  "clientTcpRtt", "clientAcceptEncoding", "tlsClientHelloLength", "tlsClientRandom", "tlsClientCiphersSha1",
  "tlsClientExtensionsSha1", "tlsClientExtensionsSha1Le", "requestPriority", "verifiedBotCategory",
];

/** EU members, the rest of the EEA (IS, LI, NO), the UK and Switzerland. */
const SKIPPED = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
  "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH", "GG", "JE", "IM", "GI",
]);

/** Whether this request comes from somewhere the site neither reads nor keeps visitors (see the top of this file). */
export function skipped(request: Request): boolean {
  const cf = (request as Request & { cf?: { country?: string; isEUCountry?: string | boolean } }).cf;
  const country = cf?.country ?? request.headers.get("cf-ipcountry") ?? "";
  return SKIPPED.has(country.toUpperCase()) || cf?.isEUCountry === "1" || cf?.isEUCountry === true;
}

type Cf = Record<string, unknown> & { botManagement?: { verifiedBot?: boolean; score?: number; ja3Hash?: string; ja4?: string } };

export function isVisitorsPath(path: string): boolean {
  return path === "/api/v" || path === "/visitors" || path === "/visitors/";
}

export async function handleVisitors(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/v") return dashboard();
  try {
    if (request.method === "GET") return json({ collect: !skipped(request) });
    if (request.method !== "POST") throw fail(405, "method-not-allowed");
    if (skipped(request)) return empty(204);
    if (!env.DB) throw fail(503, "not-configured");
    return await record(request, env.DB, url);
  } catch (e) {
    if (e instanceof HttpError) return json(e.body, e.status);
    console.error("visitors:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
    return json({ error: "server" }, 500);
  }
}

function looksLikeBot(request: Request, url: URL, cf: Cf | undefined): boolean {
  const h = request.headers;
  if (BOT_UA.test(h.get("user-agent") ?? "")) return true;
  if (cf?.botManagement?.verifiedBot || cf?.verifiedBotCategory) return true;
  let originHost = "";
  try {
    originHost = new URL(h.get("origin") ?? "").host;
  } catch {}
  if (originHost !== url.host) return true;
  const site = h.get("sec-fetch-site");
  return site !== null && site !== "same-origin";
}

async function record(request: Request, db: D1, url: URL): Promise<Response> {
  const cf = (request as Request & { cf?: Cf }).cf;
  if (looksLikeBot(request, url, cf)) return empty(204);

  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const now = Date.now();
  const key = `v:${hex((await sha256(ip)).subarray(0, 8))}`;
  const count = await db
    .prepare(
      `INSERT INTO throttle (key, count, until) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN until <= ?3 THEN 1 ELSE count + 1 END,
         until = CASE WHEN until <= ?3 THEN ?2 ELSE until END
       RETURNING count`,
    )
    .bind(key, now + 60 * 60 * 1000, now)
    .first<{ count: number }>();
  if ((count?.count ?? 1) > PER_HOUR) return empty(204);

  const body = await readJson(request, MAX_BODY);
  const fp = typeof body.fp === "string" && FP_RE.test(body.fp) ? body.fp : null;
  if (!fp || !body.data || typeof body.data !== "object") throw fail(400, "bad-reading");
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const path = text(body.path, 300);
  const referrer = text(body.referrer, 500);

  const cfKept: Record<string, unknown> = {};
  for (const k of CF_KEYS) if (cf?.[k] !== undefined) cfKept[k] = cf[k];
  if (cf?.botManagement) cfKept.botManagement = cf.botManagement;
  const headers: Record<string, string> = {};
  for (const [k, v] of request.headers) if (k !== "cookie") headers[k] = v.slice(0, 500);
  const place = [cf?.city, cf?.region, cf?.country].filter(Boolean).join(", ");
  const ua = request.headers.get("user-agent")?.slice(0, 400) ?? "";

  const data = JSON.stringify({
    ...(body.data as Record<string, unknown>),
    lsid: text(body.lsid, 64) || null,
    touch: body.touch ?? null,
    tookMs: typeof body.tookMs === "number" ? body.tookMs : null,
    server: { ip, cf: cfKept, headers },
  });

  const prev = await db.prepare("SELECT last_seen FROM visitors WHERE fp = ?").bind(fp).first<{ last_seen: number }>();
  const newVisit = !prev || now - prev.last_seen > VISIT_GAP_MS;
  const statements = [
    db
      .prepare(
        `INSERT INTO visitors (fp, first_seen, last_seen, visits, hits, ip, place, ua, last_path, data)
         VALUES (?1, ?2, ?2, 1, 1, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (fp) DO UPDATE SET last_seen = ?2, visits = visits + ?8, hits = hits + 1,
           ip = ?3, place = ?4, ua = ?5, last_path = ?6, data = ?7`,
      )
      .bind(fp, now, ip, place, ua, path, data, prev && newVisit ? 1 : 0),
  ];
  if (newVisit) {
    statements.push(
      db
        .prepare("INSERT INTO visits (fp, at, path, referrer, ip, place) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(fp, now, path, referrer, ip, place),
    );
  }
  await db.batch(statements);
  return empty(204);
}

async function dashboard(): Promise<Response> {
  const script = /<script>([\s\S]*?)<\/script>/.exec(DASHBOARD_HTML)![1];
  const digest = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script)))));
  return new Response(DASHBOARD_HTML, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        `default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; connect-src 'self'; ` +
        "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
