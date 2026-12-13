/**
 * The log's API, everything under /api/log/ (the Worker hands these requests
 * here before it falls through to the static assets). One router: check the
 * bindings, the Origin, the credentials, then dispatch. The editor's routes
 * take the session cookie; the /backup routes take only the backup bearer
 * token, and the token is good for nothing else. Errors thrown below become
 * JSON — `HttpError`s as themselves, anything else as a bare 500 (its message
 * goes to the Worker's log; nothing from the request, the documents or the
 * secrets does). Every response carries `nosniff`.
 */

import {
  checkBackupToken,
  checkOrigin,
  findSession,
  signIn,
  signOut,
  signOutEverywhere,
  status,
} from "./auth";
import * as backup from "./backup";
import * as drafts from "./drafts";
import * as guestbook from "../guestbook";
import { HttpError, fail, json, type Ctx, type Env } from "./http";
import * as media from "./media";
import * as pics from "./pics";
import * as publishing from "./publish";
import * as visibility from "./visibility";
import * as visitors from "./visitors";

type Handler = (ctx: Ctx, args: string[]) => Promise<Response> | Response;

/** [method, path pattern, handler]; a pattern's capture groups are the handler's arguments. */
const ROUTES: [string, RegExp, Handler][] = [
  ["POST", /^\/session$/, signIn],
  ["GET", /^\/session$/, status],
  ["DELETE", /^\/session$/, signOut],
  ["DELETE", /^\/sessions$/, signOutEverywhere],
  ["GET", /^\/drafts$/, drafts.list],
  ["GET", /^\/drafts\/([^/]+)$/, drafts.get],
  ["PUT", /^\/drafts\/([^/]+)$/, drafts.put],
  ["DELETE", /^\/drafts\/([^/]+)$/, drafts.remove],
  ["GET", /^\/drafts\/([^/]+)\/versions$/, drafts.versions],
  ["GET", /^\/drafts\/([^/]+)\/versions\/([^/]+)$/, drafts.version],
  ["POST", /^\/drafts\/([^/]+)\/versions$/, drafts.aside],
  ["POST", /^\/drafts\/([^/]+)\/restore\/([^/]+)$/, drafts.restore],
  ["POST", /^\/media$/, media.upload],
  ["GET", /^\/media\/([^/]+)$/, media.serve],
  ["POST", /^\/publish\/([^/]+)$/, publishing.publish],
  ["POST", /^\/visibility\/([^/]+)$/, visibility.setVisibility],
  ["GET", /^\/pics$/, pics.list],
  ["POST", /^\/pics$/, pics.create],
  ["PUT", /^\/pics\/([^/]+)$/, pics.replace],
  ["POST", /^\/pics\/([^/]+)\/visibility$/, pics.setVisibility],
  ["DELETE", /^\/pics\/([^/]+)$/, pics.remove],
  ["GET", /^\/visitors$/, visitors.list],
  ["GET", /^\/visitors\/([^/]+)$/, visitors.get],
  ["DELETE", /^\/visitors\/([^/]+)$/, visitors.remove],
  ["GET", /^\/guestbook$/, guestbook.all],
  ["POST", /^\/guestbook\/([^/]+)\/restore$/, guestbook.restore],
  ["DELETE", /^\/guestbook\/([^/]+)$/, guestbook.remove],
  ["GET", /^\/export$/, backup.dump],
  ["GET", /^\/backup$/, backup.dump],
  ["GET", /^\/backup\/media\/([^/]+)$/, backup.backupMedia],
];

/**
 * Every answer leaves with the same guard headers, JSON or picture, success or error: nothing here is meant to be
 * sniffed, framed, rendered as a page or followed by a referrer.
 */
const GUARD: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "cross-origin-resource-policy": "same-origin",
};

export async function handleLog(request: Request, env: Env): Promise<Response> {
  const res = await answer(request, env);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(GUARD)) headers.set(k, v);
  if (new URL(request.url).protocol === "https:") headers.set("strict-transport-security", "max-age=31536000");
  return new Response(res.body, { status: res.status, headers });
}

async function answer(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/log/, "") || "/";
  try {
    if (!env.DB || !env.LOG || !env.LOG_SECRET || !env.LOG_PASSPHRASE) throw fail(503, "not-configured");
    const ctx: Ctx = { env, db: env.DB, kv: env.LOG, request, url, session: "" };

    const matches = ROUTES.filter(([, re]) => re.test(path));
    if (!matches.length) throw fail(404, "not-found");
    const route = matches.find(([method]) => method === request.method);
    if (!route) throw fail(405, "method-not-allowed");

    checkOrigin(request, url);
    if (path === "/backup" || path.startsWith("/backup/")) {
      await checkBackupToken(request, env, ctx.db);
    } else if (!(request.method === "POST" && path === "/session")) {
      const session = await findSession(request, ctx.db, env.LOG_SECRET);
      if (!session) throw fail(401, "signed-out");
      ctx.session = session;
    }

    const args = (route[1].exec(path)!.slice(1) as string[]).map(safeDecode);
    return await route[2](ctx, args);
  } catch (e) {
    if (e instanceof HttpError) {
      const retry: Record<string, string> = e.status === 429 ? { "retry-after": String(e.body.retryAfter ?? 900) } : {};
      return json(e.body, e.status, { "x-content-type-options": "nosniff", ...retry });
    }
    console.error("log api:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
    return json({ error: "server" }, 500, { "x-content-type-options": "nosniff" });
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
