/**
 * The Worker in front of the static site (wrangler.jsonc: `main`, with the
 * assets bound as ASSETS and run first through here). aviyadava.com is the
 * site's address (Oct 28); the old address and the www names send every
 * request there for good, path and query kept. Everything else — the
 * canonical host, workers.dev, a local `wrangler dev` — is served as-is, except
 * /api/log/*, the log's editor API (worker/log/), /api/guestbook, the globe's guestbook (worker/guestbook/), and
 * /log* and /pics*, the public log and the picture diary made from its database (worker/site/), and /api/v and
 * /visitors, the visitor readings and their dashboard (worker/visitors/), which answer here instead.
 */

import { handleGuestbook } from "./guestbook";
import { handleLog } from "./log";
import type { Env } from "./log/http";
import { handleSite, isLogPath } from "./site";
import { isPicsPath } from "./site/pics";
import type { Ctx } from "./site/respond";
import { handleVisitors, isVisitorsPath } from "./visitors";

const CANONICAL = "aviyadava.com";
const MOVED = new Set(["halcyn.dev", "www.halcyn.dev", "www.aviyadava.com"]);

const worker = {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const url = new URL(request.url);
    if (MOVED.has(url.hostname)) {
      url.protocol = "https:";
      url.hostname = CANONICAL;
      url.port = "";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === "/api/log" || url.pathname.startsWith("/api/log/")) return handleLog(request, env);
    if (isVisitorsPath(url.pathname)) return handleVisitors(request, env);
    if (url.pathname === "/api/guestbook") return handleGuestbook(request, env);
    if (isLogPath(url.pathname) || isPicsPath(url.pathname)) return handleSite(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
};

export default worker;
