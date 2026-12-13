/**
 * The public picture diary (/pics), served from the database like the log (index.ts): `next build` writes one
 * shell, /pics, plus its React flight files, and this sets the diary's pictures and words into it. There is one page:
 * a set has no address of its own. The same cache by generation, the same strong ETags, and the same one 404 for
 * everything that isn't the page, a picture of a visible set or the editor. Nothing here is linked from anywhere, and every response leaves with `x-robots-tag` (index.ts adds it).
 * The editor at /pics/write is the build's own static page.
 */

import type { D1, Env } from "../log/http";
import { indexHtml } from "../../src/lib/pics/render";
import { FillError, fillHtml, type Fill, type Needs } from "./fill";
import * as data from "./pics-data";
import { assetText, htmlPage, type Built, type Ctx } from "./respond";
import { editor, flightFile, page } from "./serve";

const DESC = "Pictures.";

/** The index is every set (there is no archive); this only bounds one page's size. Pictures below the fold load lazily. */
const MAX_SETS = 1000;

/** The shell the page is set into, and what it must hold (scripts/check-log-shell.mjs checks the build has it). */
const SHELL = { path: "/pics", needs: ["MAIN", "TITLE", "DESC", "PATH"] as Needs };

/** True for every path the diary owns, so the Worker hands it to the site (index.ts at the root decides). */
export function isPicsPath(path: string): boolean {
  return /^\/pics/i.test(path);
}

/** The diary's answer to a path, or null for the 404. `path` is decoded, without a trailing slash. */
export async function route(request: Request, env: Env, ctx: Ctx, url: URL, path: string): Promise<Response | null> {
  if (path === "/pics") return page(request, env, ctx, url, path, (db) => shell(env, url, db));
  if (path === "/pics.txt" || /^\/pics\/__next[A-Za-z0-9._!$-]*\.txt$/.test(path)) {
    return flightFile(request, env, ctx, url, path, (db) => content(env, db));
  }
  if (path === "/pics/write") return editor(request, env, url, "/pics/write");
  if (path === "/pics/write.txt" || /^\/pics\/write\/__next[A-Za-z0-9._!$-]*\.txt$/.test(path)) return editor(request, env, url, path);
  const img = /^\/pics\/img\/([A-Za-z0-9_-]{8,40})\.(jpg|png|webp|gif)$/.exec(path);
  if (img) return page(request, env, ctx, url, path, (db) => picture(env, db, img[1], img[2]));
  return null;
}

/** The page, set into its shell. */
async function shell(env: Env, url: URL, db?: D1): Promise<Built> {
  const text = await assetText(env, url, SHELL.path);
  if (!text) throw new FillError("no shell");
  return htmlPage(fillHtml(text, await content(env, db), SHELL.needs));
}

/** What the shell is filled with: every visible set, from the database. */
async function content(env: Env, db?: D1): Promise<Fill> {
  const d = db ?? env.DB;
  if (!d) throw new FillError("no database");
  return { MAIN: indexHtml(await data.newest(d, MAX_SETS)), TITLE: "Pictures — Avi Yadava", DESC, PATH: "pics" };
}

async function picture(env: Env, db: D1, id: string, ext: string): Promise<Built | null> {
  if (!env.LOG) throw new FillError("no media store");
  const m = await data.publicMedia(db, env.LOG, id, ext);
  return m ? { body: new Uint8Array(m.bytes), type: m.type } : null;
}
