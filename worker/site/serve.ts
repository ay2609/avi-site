/**
 * What the public log and the picture diary share in serving a page (index.ts for /log, pics.ts for /pics): the
 * cache keyed by generation, a shell's flight file, and the editor's static page. Moved here as it was; the log's
 * behaviour is the same. See index.ts for how the cache and the generation work.
 */

import type { D1, Env } from "../log/http";
import * as data from "./data";
import { fillFlight, hasPlaceholder, type Fill } from "./fill";
import { bytes, etagOf, htmlPage, reply, secure, unavailable, assetText, type Built, type Ctx } from "./respond";

const cacheStore = () => (caches as unknown as { default: Cache }).default;

/** Reads the generation, serves the finished page from the cache or makes it, and answers the client. A null page is the 404. */
export async function page(
  request: Request,
  env: Env,
  ctx: Ctx,
  url: URL,
  path: string,
  make: (db: D1) => Promise<Built | null>,
): Promise<Response | null> {
  const db = env.DB;
  if (!db) return unavailable(request, url, 503);
  const gen = await data.generation(db);
  if (!gen) return unavailable(request, url, 503);
  // Keyed on the site's own host: the Cache API on a custom domain is only sure to keep keys in its own zone. The
  // path can't be asked for from outside (the Worker answers every /__log-cache address with nothing it stores).
  // The deploy's version is in the key too: a page set into an older build's shell names that build's script files,
  // which a new deploy no longer has, and nothing in the database changes when only the code does.
  const key = new Request(`${url.origin}/__log-cache/${env.VERSION?.id ?? "dev"}/${gen}${path}`);
  const cache = cacheStore();
  const hit = await cache.match(key);
  if (hit) {
    const built: Built = {
      body: new Uint8Array(await hit.arrayBuffer()),
      type: hit.headers.get("content-type") ?? "text/plain",
      extra: hit.headers.has("content-security-policy") ? { "content-security-policy": hit.headers.get("content-security-policy")! } : undefined,
    };
    return reply(request, url, built, hit.headers.get("etag") ?? undefined);
  }
  const built = await make(db);
  if (!built) return null;
  const etag = await etagOf(built.body);
  const stored = new Headers({ ...built.extra, "content-type": built.type, etag, "cache-control": "public, max-age=86400" });
  ctx.waitUntil(cache.put(key, new Response(built.body, { headers: stored })));
  return reply(request, url, built, etag);
}

/**
 * A shell's flight file (`.txt`) the router fetches when the front page slides into the log (or a page of the
 * site's own is opened by a soft navigation), filled like the page by `fill`; null from it is the 404.
 */
export async function flightFile(
  request: Request,
  env: Env,
  ctx: Ctx,
  url: URL,
  path: string,
  fill: (db: D1) => Promise<Fill | null>,
): Promise<Response | null> {
  const text = await assetText(env, url, path);
  if (text === null) return null;
  const type = "text/plain; charset=utf-8";
  if (!hasPlaceholder(text)) return reply(request, url, { body: bytes(text), type });
  return page(request, env, ctx, url, path, async (db) => {
    const f = await fill(db);
    return f ? { body: bytes(fillFlight(text, f, [])), type } : null;
  });
}

/** The editor page and its files: static, but with the site's headers and kept out of search. */
export async function editor(request: Request, env: Env, url: URL, path: string): Promise<Response | null> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, url), { redirect: "manual" }));
  if (res.status !== 200) return null;
  const isHtml = (res.headers.get("content-type") ?? "").includes("text/html");
  const headers = new Headers({ "content-type": res.headers.get("content-type") ?? "text/plain" });
  if (isHtml) headers.set("content-security-policy", await editorCsp(path, res));
  secure(url, headers);
  headers.set("x-robots-tag", "noindex");
  headers.set("cache-control", "no-cache");
  return new Response(request.method === "HEAD" ? null : res.body, { status: 200, headers });
}

const editorPolicies = new Map<string, Promise<string>>();

/** An editor page's CSP, hashed once per Worker instance: the page is the build's file, the same for everyone. */
function editorCsp(path: string, res: Response): Promise<string> {
  let p = editorPolicies.get(path);
  if (!p) {
    p = res
      .clone()
      .text()
      .then(async (t) => (await htmlPage(t)).extra!["content-security-policy"]);
    editorPolicies.set(path, p);
  }
  return p;
}
