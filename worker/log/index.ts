/**
 * The log's API, everything under /api/log/ (the Worker hands these requests
 * here before it falls through to the static assets). One router: check the
 * bindings, the Origin, the session, then dispatch. Errors thrown below become
 * JSON — `HttpError`s as themselves, GitHub failures as 502 `{error, detail}`,
 * anything else as a bare 500 (its message goes to the Worker's log, nothing
 * from the request or the secrets does).
 */

import { checkOrigin, hasSession, signIn, signOut } from "./auth";
import * as deploy from "./deploy";
import * as drafts from "./drafts";
import { GitHubError } from "./github";
import { HttpError, fail, json, type Ctx, type Env } from "./http";
import * as importing from "./import";
import * as media from "./media";
import * as publishing from "./publish";

type Handler = (ctx: Ctx, arg: string) => Promise<Response> | Response;

/** [method, path pattern, handler]; a pattern's one capture group is the handler's argument. */
const ROUTES: [string, RegExp, Handler][] = [
  ["POST", /^\/session$/, signIn],
  ["GET", /^\/session$/, () => json({ ok: true })],
  ["DELETE", /^\/session$/, signOut],
  ["GET", /^\/drafts$/, drafts.list],
  ["GET", /^\/drafts\/([^/]+)$/, drafts.get],
  ["PUT", /^\/drafts\/([^/]+)$/, drafts.put],
  ["DELETE", /^\/drafts\/([^/]+)$/, drafts.remove],
  ["POST", /^\/media$/, media.upload],
  ["GET", /^\/media\/([^/]+)$/, media.serve],
  ["POST", /^\/import\/([^/]+)$/, importing.importPost],
  ["POST", /^\/publish\/([^/]+)$/, publishing.publish],
  ["POST", /^\/unpublish\/([^/]+)$/, publishing.unpublish],
  ["GET", /^\/deploy\/([^/]+)$/, deploy.status],
];

export async function handleLog(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/log/, "") || "/";
  try {
    if (!env.LOG || !env.LOG_SECRET || !env.LOG_PASSPHRASE) throw fail(503, "not-configured");
    const ctx: Ctx = { env, kv: env.LOG, request, url };

    const matches = ROUTES.filter(([, re]) => re.test(path));
    if (!matches.length) throw fail(404, "not-found");
    const route = matches.find(([method]) => method === request.method);
    if (!route) throw fail(405, "method-not-allowed");

    checkOrigin(request, url);
    const signingIn = request.method === "POST" && path === "/session";
    if (!signingIn && !(await hasSession(request, env.LOG_SECRET))) throw fail(401, "signed-out");

    const arg = route[1].exec(path)![1] ?? "";
    return await route[2](ctx, arg ? safeDecode(arg) : arg);
  } catch (e) {
    if (e instanceof HttpError) {
      const retry: Record<string, string> = e.status === 429 ? { "retry-after": String(e.body.retryAfter ?? 900) } : {};
      return json(e.body, e.status, retry);
    }
    if (e instanceof GitHubError) return json({ error: "github", detail: e.message }, 502);
    console.error("log api:", e instanceof Error ? e.message : "unknown error");
    return json({ error: "server" }, 500);
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
