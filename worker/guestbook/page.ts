/**
 * The owner's page for the globe's guestbook, at /guestbook (noindex; /visitors, its old address, sends here): every
 * signature, newest first, each with a Remove that takes it off the globe (it stays here, struck through, with a Put
 * back). Its data comes from /api/log/guestbook, so it needs the log's sign-in (the cookie is sent there only). What a
 * signer typed is only ever set as text, never as markup. One inline script, allowed by its hash.
 */

const BOOK_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Guestbook</title>
<style>
:root { --bg: #fff; --ink: #111; --dim: #777; --line: #e4e4e4; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d0d0d; --ink: #e8e8e8; --dim: #8a8a8a; --line: #262626; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px 16px 60px; background: var(--bg); color: var(--ink);
  font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
header { display: flex; flex-wrap: wrap; gap: 8px 20px; align-items: baseline; margin-bottom: 16px; }
h1 { font-size: 15px; margin: 0; font-weight: 600; }
.dim { color: var(--dim); }
button { font: inherit; color: inherit; background: none; border: 1px solid var(--line); padding: 3px 8px; cursor: pointer; }
.wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 6px 8px 6px 0; border-bottom: 1px solid var(--line); vertical-align: top; white-space: nowrap; }
th { font-weight: 500; color: var(--dim); }
td.wide { white-space: normal; max-width: 320px; overflow-wrap: anywhere; }
@media (max-width: 600px) { .where { display: none; } }
tr.off td.wide, tr.off td.who { text-decoration: line-through; color: var(--dim); }
</style></head>
<body>
<header><h1>Guestbook</h1><span id="n" class="dim">Loading…</span><button id="reload">Reload</button></header>
<div class="wrap"><table id="gb" hidden><thead><tr><th>Signed</th><th>Name</th><th>Line</th><th class="where">Where</th><th></th></tr></thead><tbody></tbody></table></div>
<script>
(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = String(text); if (cls) e.className = cls; return e; };
  const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  // Remove takes a signature off the globe and keeps it here; Put back returns it.
  async function book() {
    const res = await fetch("/api/log/guestbook", { credentials: "same-origin" });
    if (!res.ok) {
      $("#n").textContent = res.status === 401 ? "Signed out. Sign in at /log/write on this device, then reload." : "Couldn't load (" + res.status + ").";
      return;
    }
    const { entries } = await res.json();
    const shown = entries.filter((e) => e.visible).length;
    $("#n").textContent = entries.length
      ? shown + " on the globe" + (entries.length > shown ? " · " + (entries.length - shown) + " removed" : "")
      : "nobody has signed yet";
    const body = $("#gb tbody");
    body.replaceChildren();
    for (const e of entries) {
      const tr = el("tr", null, e.visible ? "" : "off");
      const where = Math.abs(e.lat).toFixed(1) + (e.lat < 0 ? "°S " : "°N ") + Math.abs(e.lon).toFixed(1) + (e.lon < 0 ? "°W" : "°E");
      tr.append(el("td", when(e.at)), el("td", e.name || "—", "who"), el("td", e.line, "wide"), el("td", where, "where"));
      tr.children[0].title = new Date(e.at).toString() + "\\nid " + e.id;
      const act = el("button", e.visible ? "Remove" : "Put back");
      act.onclick = async () => {
        act.disabled = true;
        const url = "/api/log/guestbook/" + encodeURIComponent(e.id) + (e.visible ? "" : "/restore");
        const r = await fetch(url, { method: e.visible ? "DELETE" : "POST", credentials: "same-origin" });
        if (r.ok) book(); else { act.disabled = false; act.textContent = "Failed (" + r.status + ")"; }
      };
      const td = el("td");
      td.append(act);
      tr.append(td);
      body.append(tr);
    }
    $("#gb").hidden = entries.length === 0;
  }

  const load = () => book().catch(() => { $("#n").textContent = "Couldn't load."; });
  $("#reload").onclick = load;
  load();
})();
</script>
</body></html>`;

export function isBookPath(path: string): boolean {
  return path === "/guestbook" || path === "/guestbook/" || path === "/visitors" || path === "/visitors/";
}

export async function bookPage(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/visitors")) return Response.redirect(new URL("/guestbook", url).toString(), 301);
  const script = /<script>([\s\S]*?)<\/script>/.exec(BOOK_HTML)![1];
  const digest = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script)))));
  return new Response(BOOK_HTML, {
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
