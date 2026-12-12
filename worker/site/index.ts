/**
 * The public log, served from the database (Worker side of /log; the editor's API is worker/log/). `next build`
 * writes three shells (the index, the archive and one post shell at /log-shell/post, outside /log so no post can be
 * it) plus their React flight files; this sets the log's words into them (fill.ts), so a post shows within a second or
 * two of publishing, and nothing a reader can see is in the build.
 *
 * Caching: each request reads the generation `meta.gen` (bumped in the same transaction as every change to what the
 * public can see), then looks for the finished response in `caches.default` under `<deploy version>/<gen><path>`. A hide, a show or an
 * edit makes a new generation, so the old copy is never asked for again: it can't be served after a hide, and
 * a client's `If-None-Match` is answered 304 only when it is the current generation's body. Browsers are told to
 * revalidate every time. A 404 is never cached.
 *
 * Every address that isn't a visible post, picture or page gets the one 404: a hidden post, a draft, a malformed
 * slug and a slug that never existed can't be told apart.
 */

import type { D1, Env } from "../log/http";
import { isValidSlug } from "../../src/lib/log/format";
import { excerpt } from "../../src/lib/log/markdown";
import { INDEX_SHOWN, archiveHtml, indexHtml, postPageHtml } from "../../src/lib/log/render";
import * as data from "./data";
import { feedXml, postsJson, FEED_DESCRIPTION } from "./feed";
import { FillError, fillFlight, fillHtml, hasPlaceholder, type Fill, type Needs } from "./fill";
import { assetText, bytes, etagOf, htmlPage, notFound, reply, secure, unavailable, type Built, type Ctx } from "./respond";

const INDEX_DESC = FEED_DESCRIPTION;
const ARCHIVE_DESC = "Every post in the log, newest first.";

type Shell = "index" | "archive" | "post";

/** The shell page each kind is set into, and what it must hold. */
const SHELLS: Record<Shell, { path: string; needs: Needs }> = {
  index: { path: "/log", needs: ["MAIN", "TITLE", "DESC", "PATH"] },
  archive: { path: "/log/archive", needs: ["MAIN", "TITLE", "DESC", "PATH", "OGIMG"] },
  post: { path: "/log-shell/post", needs: ["MAIN", "TITLE", "DESC", "PATH", "DATE", "OGIMG"] },
};

/**
 * True for every path the log owns, so the Worker hands it here (index.ts at the root decides). Anything that so
 * much as starts with "/log" in any case — /log%2f…, /LOG, /log-shell — comes here and gets the log's 404 and
 * headers rather than the static assets' own redirects; nothing else on the site begins that way.
 */
export function isLogPath(path: string): boolean {
  return /^\/log/i.test(path);
}

const cacheStore = () => (caches as unknown as { default: Cache }).default;

export async function handleSite(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: secure(url, new Headers({ allow: "GET, HEAD", "cache-control": "no-store" })) });
  }
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return notFound(request, env, url);
  }
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  try {
    return (await route(request, env, ctx, url, path)) ?? (await notFound(request, env, url));
  } catch (e) {
    // Nothing of the cause leaves here: not the query, not the page.
    console.error("log site:", e instanceof FillError ? e.message : e instanceof Error ? e.name : "error");
    return unavailable(request, url, e instanceof FillError ? 500 : 503);
  }
}

async function route(request: Request, env: Env, ctx: Ctx, url: URL, path: string): Promise<Response | null> {
  if (path === "/log") return page(request, env, ctx, url, path, (db) => shell("index", env, url, db));
  if (path === "/log.txt" || /^\/log\/__next[A-Za-z0-9._!$-]*\.txt$/.test(path)) return flight(request, env, ctx, url, path, "index");
  if (path === "/log/archive") return page(request, env, ctx, url, path, (db) => shell("archive", env, url, db));
  if (path === "/log/archive.txt" || /^\/log\/archive\/__next[A-Za-z0-9._!$-]*\.txt$/.test(path)) {
    return flight(request, env, ctx, url, path, "archive");
  }
  if (path === "/log/write") return editor(request, env, url, "/log/write");
  if (path === "/log/write.txt" || /^\/log\/write\/__next[A-Za-z0-9._!$-]*\.txt$/.test(path)) return editor(request, env, url, path);
  if (/^\/log\/opengraph-image-[a-z0-9]+$/.test(path)) return passthrough(request, env, url, path);
  if (path === "/log/feed.xml") return page(request, env, ctx, url, path, (db) => feed(db));
  if (path === "/log/posts.json") return page(request, env, ctx, url, path, (db) => list(db));
  const img = /^\/log\/img\/([A-Za-z0-9_-]{1,64})\.(jpg|jpeg|png|webp|gif)$/.exec(path);
  if (img) return page(request, env, ctx, url, path, (db) => picture(env, db, img[1], img[2]));
  const slug = /^\/log\/([^/]+)$/.exec(path)?.[1];
  if (slug && isValidSlug(slug)) return page(request, env, ctx, url, path, (db) => shell("post", env, url, db, slug));
  return null;
}

/** Reads the generation, serves the finished page from the cache or makes it, and answers the client. A null page is the 404. */
async function page(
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

/** The index, the archive or one post, set into its shell. */
async function shell(kind: Shell, env: Env, url: URL, db?: D1, slug?: string): Promise<Built | null> {
  const { fill } = await content(kind, env, url, db, slug);
  if (!fill) return null;
  const text = await assetText(env, url, SHELLS[kind].path);
  if (!text) throw new FillError("no shell");
  return htmlPage(fillHtml(text, fill, SHELLS[kind].needs));
}

/** What a shell is filled with, from the database; null fill for a post that isn't visible. */
async function content(kind: Shell, env: Env, url: URL, db?: D1, slug?: string): Promise<{ fill: Fill | null }> {
  const d = db ?? env.DB;
  if (!d) throw new FillError("no database");
  const og = kind === "index" ? undefined : await ogImage(env, url);
  if (kind === "index") {
    const posts = await data.newest(d, INDEX_SHOWN + 1);
    const html = indexHtml(posts.slice(0, INDEX_SHOWN), posts.length > INDEX_SHOWN);
    return { fill: { MAIN: html, TITLE: "Log — Avi Yadava", DESC: INDEX_DESC, PATH: "log" } };
  }
  if (kind === "archive") {
    const rows = await data.archive(d);
    return { fill: { MAIN: archiveHtml(rows), TITLE: "Archive — Log — Avi Yadava", DESC: ARCHIVE_DESC, PATH: "log/archive", OGIMG: og } };
  }
  const p = slug ? await data.post(d, slug) : null;
  if (!p) return { fill: null };
  return {
    fill: {
      MAIN: postPageHtml(p),
      TITLE: `${p.meta.title} — Avi Yadava`,
      DESC: p.meta.dek || excerpt(p.body) || INDEX_DESC,
      PATH: `log/${p.slug}`,
      DATE: p.meta.date,
      OGIMG: og,
    },
  };
}

/** The log card's address, as the build wrote it into the index shell (the hash in its name changes with the card). */
async function ogImage(env: Env, url: URL): Promise<string> {
  const text = await assetText(env, url, "/log");
  const m = text && /<meta property="og:image" content="https:\/\/aviyadava\.com\/(log\/opengraph-image-[a-z0-9]+(?:\?[a-f0-9]+)?)"/.exec(text);
  if (!m) throw new FillError("no og image");
  return m[1];
}

/** A shell's flight file (`.txt`) the router fetches when the front page slides into the log, filled like the page. */
async function flight(request: Request, env: Env, ctx: Ctx, url: URL, path: string, kind: "index" | "archive"): Promise<Response | null> {
  const text = await assetText(env, url, path);
  if (text === null) return null;
  const type = "text/plain; charset=utf-8";
  if (!hasPlaceholder(text)) return reply(request, url, { body: bytes(text), type });
  return page(request, env, ctx, url, path, async (db) => {
    const { fill } = await content(kind, env, url, db);
    return fill ? { body: bytes(fillFlight(text, fill, [])), type } : null;
  });
}

async function feed(db: D1): Promise<Built> {
  return { body: bytes(feedXml(await data.newest(db, 200))), type: "application/rss+xml; charset=utf-8" };
}

async function list(db: D1): Promise<Built> {
  return { body: bytes(postsJson(await data.archive(db))), type: "application/json; charset=utf-8" };
}

async function picture(env: Env, db: D1, id: string, ext: string): Promise<Built | null> {
  if (!env.LOG) throw new FillError("no media store");
  const m = await data.publicMedia(db, env.LOG, id, ext);
  return m ? { body: new Uint8Array(m.bytes), type: m.type } : null;
}

/** The editor page and its files: static, but with the log's headers and kept out of search. */
async function editor(request: Request, env: Env, url: URL, path: string): Promise<Response | null> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, url), { redirect: "manual" }));
  if (res.status !== 200) return null;
  const isHtml = (res.headers.get("content-type") ?? "").includes("text/html");
  const headers = new Headers({ "content-type": res.headers.get("content-type") ?? "text/plain" });
  if (isHtml) headers.set("content-security-policy", await editorCsp(res));
  secure(url, headers);
  headers.set("x-robots-tag", "noindex");
  headers.set("cache-control", "no-cache");
  return new Response(request.method === "HEAD" ? null : res.body, { status: 200, headers });
}

let editorPolicy: Promise<string> | undefined;

/** The editor page's CSP, hashed once per Worker instance: the page is the build's file, the same for everyone. */
function editorCsp(res: Response): Promise<string> {
  editorPolicy ??= res
    .clone()
    .text()
    .then(async (t) => (await htmlPage(t)).extra!["content-security-policy"]);
  return editorPolicy;
}

/** A built file as it is (the log card), with the log's headers. */
async function passthrough(request: Request, env: Env, url: URL, path: string): Promise<Response | null> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, url), { redirect: "manual" }));
  if (res.status !== 200) return null;
  const headers = new Headers(res.headers);
  secure(url, headers);
  return new Response(request.method === "HEAD" ? null : res.body, { status: 200, headers });
}
