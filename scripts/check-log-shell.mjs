#!/usr/bin/env node
/**
 * Run after `next build`: checks that the log's three shells in out/ still hold every placeholder the Worker fills
 * (worker/site/fill.ts), in the markup and again in the inline flight scripts, and that their flight files do
 * too. If a Next upgrade or a change to a shell moves them, the Worker would refuse to serve the log (500); this
 * fails the build step first. It also checks that no post text or picture was built into out/. The picture
 * diary's one shell (/pics) is checked the same way.
 * Keep SHELLS in step with worker/site/index.ts and worker/site/pics.ts.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "out");
const KNOWN = new Set(["MAIN", "TITLE", "DESC", "PATH", "DATE", "OGIMG"]);
const SHELLS = [
  { html: "log.html", flightDir: "log", flight: ["log.txt"], needs: ["MAIN", "TITLE", "DESC", "PATH"] },
  { html: "log/archive.html", flightDir: "log/archive", flight: ["log/archive.txt"], needs: ["MAIN", "TITLE", "DESC", "PATH", "OGIMG"] },
  { html: "log-shell/post.html", flightDir: null, flight: [], needs: ["MAIN", "TITLE", "DESC", "PATH", "DATE", "OGIMG"] },
  // The picture diary's shells (worker/site/pics.ts): no card, no date.
  { html: "pics.html", flightDir: "pics", flight: ["pics.txt"], needs: ["MAIN", "TITLE", "DESC", "PATH"] },
];

const errors = [];
const fail = (m) => errors.push(m);
const names = (t) => [...t.matchAll(/__LOG_([A-Z]+)__/g)].map((m) => m[1]);

for (const s of SHELLS) {
  const file = join(OUT, s.html);
  if (!existsSync(file)) {
    fail(`${s.html}: missing`);
    continue;
  }
  const html = readFileSync(file, "utf8");
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const inScript = new Set(scripts.flatMap(names));
  const inMarkup = new Set(names(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")));
  for (const n of s.needs) {
    if (!inMarkup.has(n)) fail(`${s.html}: ${n} missing in the markup`);
    if (!inScript.has(n)) fail(`${s.html}: ${n} missing in the inline scripts`);
  }
  for (const n of [...inMarkup, ...inScript]) if (!KNOWN.has(n)) fail(`${s.html}: unknown placeholder ${n}`);
  for (const n of KNOWN) if ((inMarkup.has(n) || inScript.has(n)) && !s.needs.includes(n)) fail(`${s.html}: unexpected ${n}`);
  const files = [...s.flight];
  if (s.flightDir && existsSync(join(OUT, s.flightDir))) {
    for (const f of readdirSync(join(OUT, s.flightDir))) if (f.startsWith("__next") && f.endsWith(".txt")) files.push(`${s.flightDir}/${f}`);
  }
  let main = 0;
  let head = 0;
  for (const f of files) {
    const t = readFileSync(join(OUT, f), "utf8");
    const found = new Set(names(t));
    for (const n of found) if (!KNOWN.has(n) || !s.needs.includes(n)) fail(`${f}: unexpected placeholder ${n}`);
    if (found.has("MAIN")) main++;
    if (found.has("TITLE") && found.has("DESC") && found.has("PATH")) head++;
  }
  if (s.flightDir && (main < 1 || head < 1)) fail(`${s.flightDir}: flight files lack MAIN (${main}) or the head (${head})`);
}

const index = existsSync(join(OUT, "log.html")) ? readFileSync(join(OUT, "log.html"), "utf8") : "";
if (!/<meta property="og:image" content="https:\/\/aviyadava\.com\/log\/opengraph-image-[a-z0-9]+(?:\?[a-f0-9]+)?"/.test(index)) {
  fail("log.html: no og:image the Worker can read");
}
if (!readdirSync(join(OUT, "log")).some((f) => /^opengraph-image-[a-z0-9]+$/.test(f))) fail("out/log: no opengraph-image-*");

// No post, no picture, no per-post page in the build.
for (const p of ["log/img", "log/hello.html", "log/hello.txt", "log/feed.xml", "log/posts.json"]) {
  if (existsSync(join(OUT, p))) fail(`out/${p} must not exist: the log is served from the database`);
}
for (const f of readdirSync(join(OUT, "log"))) {
  if (/\.html$/.test(f) && !["archive.html", "write.html"].includes(f)) fail(`out/log/${f}: a page of the log built into the site`);
  if (statSync(join(OUT, "log", f)).isDirectory() && !["archive", "write"].includes(f)) fail(`out/log/${f}/: unexpected`);
}

// Nothing of the picture diary but its shells and its editor: no set, no picture, no per-set page.
for (const p of ["pics/img", "pics/hello.html"]) {
  if (existsSync(join(OUT, p))) fail(`out/${p} must not exist: the diary is served from the database`);
}
if (existsSync(join(OUT, "pics"))) {
  for (const f of readdirSync(join(OUT, "pics"))) {
    if (/\.html$/.test(f) && !["write.html"].includes(f)) fail(`out/pics/${f}: a page of the diary built into the site`);
    if (statSync(join(OUT, "pics", f)).isDirectory() && !["write"].includes(f)) fail(`out/pics/${f}/: unexpected`);
  }
}
if (existsSync(join(OUT, "pics-shell"))) {
  fail("out/pics-shell: a set has no page of its own any more");
}

if (errors.length) {
  console.error(`check-log-shell: ${errors.length} problem(s)\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("check-log-shell: ok");
