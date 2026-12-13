/**
 * The /visitors page: one table of visitors, newest first, a click opens a visitor's full reading and visits. Its data
 * comes from /api/log/visitors, so it needs the log's sign-in (the cookie is sent there only). Everything a visitor
 * sent is untrusted, so it's only ever set as text, never as markup. One inline script, allowed by its hash
 * (worker/visitors/index.ts). Rows carry a "VPN?" flag and a machine tag that joins one computer's browsers (both guesses,
 * worked out here from the list). "Ignore this device" sets a flag the collector reads, so the owner's own visits stop.
 * Above the visitors, the globe's guestbook: every signature, newest first, each with a Remove that takes it off the
 * globe (it stays here, struck through, with a Put back), from /api/log/guestbook, and the visitor who left it (a
 * "~" when it's only a guess from the address); its link opens that visitor, whose row says "signed".
 */

export const DASHBOARD_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Visitors</title>
<style>
:root { --bg: #fff; --ink: #111; --dim: #777; --line: #e4e4e4; --hi: #f4f4f4; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d0d0d; --ink: #e8e8e8; --dim: #8a8a8a; --line: #262626; --hi: #181818; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px 16px 60px; background: var(--bg); color: var(--ink);
  font: 13px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
header { display: flex; flex-wrap: wrap; gap: 8px 20px; align-items: baseline; margin-bottom: 16px; }
h1 { font-size: 15px; margin: 0; font-weight: 600; }
.dim { color: var(--dim); }
.flag { color: #d33; margin-left: 6px; cursor: help; }
button { font: inherit; color: inherit; background: none; border: 1px solid var(--line); padding: 3px 8px; cursor: pointer; }
.wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; min-width: 860px; }
th, td { text-align: left; padding: 6px 10px 6px 0; border-bottom: 1px solid var(--line); vertical-align: top; white-space: nowrap; }
th { font-weight: 500; color: var(--dim); }
td.wide { white-space: normal; max-width: 320px; overflow-wrap: anywhere; }
tr.row { cursor: pointer; }
tr.row:hover { background: var(--hi); }
tr.open td { padding: 10px 0 16px; background: var(--hi); }
pre { margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 12px; }
table.visits { width: auto; min-width: 0; margin: 4px 0; }
.visits td { border: 0; padding: 1px 12px 1px 0; }
#msg { margin: 30px 0; }
h2 { font-size: 13px; margin: 0 0 6px; font-weight: 600; }
h2 span { font-weight: 400; margin-left: 10px; }
#book { margin-bottom: 28px; }
#gb { min-width: 0; }
#gb td { padding-right: 8px; }
a.fp { color: inherit; cursor: pointer; text-decoration: underline dotted; }
tr.row.hit { outline: 1px solid var(--dim); }
@media (max-width: 600px) { #gb .where { display: none; } }
#gb tr.off td.wide, #gb tr.off td.who { text-decoration: line-through; color: var(--dim); }
</style></head>
<body>
<header><h1>Visitors</h1><span id="totals" class="dim"></span><button id="ignore"></button><button id="reload">Reload</button></header>
<section id="book"><h2>Guestbook<span id="gbn" class="dim"></span></h2>
<div class="wrap"><table id="gb" hidden><thead><tr><th>Signed</th><th>Name</th><th>Line</th><th class="where">Where</th><th>Visitor</th><th></th></tr></thead><tbody></tbody></table></div></section>
<h2>Visitors</h2>
<div id="msg" class="dim">Loading…</div>
<div class="wrap"><table id="t" hidden><thead><tr>
<th>Visitor</th><th>Machine</th><th>Last seen</th><th>First seen</th><th>Visits</th><th>Place</th><th>Network</th><th>Device</th><th>GPU</th><th>Screen</th><th>Last page</th><th>IP</th>
</tr></thead><tbody></tbody></table></div>
<script>
(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = String(text); if (cls) e.className = cls; return e; };
  const ago = (t) => {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return s + "s ago"; if (s < 3600) return Math.round(s / 60) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago"; return Math.round(s / 86400) + "d ago";
  };
  const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const device = (v) => {
    const ua = v.ua || "";
    const browser = /Edg\\//.test(ua) ? "Edge" : /Firefox\\//.test(ua) ? "Firefox" : /Chrome\\//.test(ua) ? "Chrome" : /Safari\\//.test(ua) ? "Safari" : "?";
    const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : (v.platform || "?");
    return browser + " · " + os;
  };

  // A likely VPN, proxy or relay: the browser's clock is in a different UTC offset from where the address is, or the
  // address belongs to a VPN, cloud or relay network. Either can be wrong (travel, a hotspot), hence the "?".
  const HOSTING = /vpn|nord|mullvad|proton|express|surfshark|private internet|m247|datacamp|cdn77|leaseweb|ovh|hetzner|digitalocean|linode|akamai|vultr|choopa|contabo|amazon|google|microsoft|oracle|cloudflare|fastly|apple|zscaler|tefincom|packethub|clouvider|hostinger|ionos/i;
  const offset = (tz) => {
    try {
      const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" })
        .formatToParts(new Date()).find((p) => p.type === "timeZoneName").value;
      const m = /GMT([+-])(\\d+)(?::(\\d+))?/.exec(name);
      return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
    } catch { return null; }
  };
  const vpnSigns = (v) => {
    const signs = [];
    if (v.tz && v.ip_tz) {
      const a = offset(v.tz), b = offset(v.ip_tz);
      if (a !== null && b !== null && a !== b) signs.push("browser clock " + v.tz + ", address in " + v.ip_tz);
    }
    if (v.network && HOSTING.test(v.network)) signs.push("network " + v.network + " is a VPN, cloud or relay provider");
    return signs;
  };
  const osOf = (ua) => /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "?";
  // Browsers on one machine share what the hardware and OS decide (OS, screen and pixel ratio, colour gamut, HDR,
  // touch points, microphone and camera counts, time zone) and, used together, an address. Not colour depth: Chrome
  // says 30 where Safari says 24 on the same Mac. Visitors that match on the first and share any address are one machine. A guess:
  // two identical laptops on one network would be joined too.
  function machines(visitors) {
    const parent = new Map(visitors.map((v) => [v.fp, v.fp]));
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    const byKey = new Map();
    for (const v of visitors) {
      const key = [osOf(v.ua || ""), v.screen, v.gamut, v.hdr, v.touch_points, v.inputs, v.tz].join("|");
      for (const w of byKey.get(key) || []) {
        if ((w.ips || []).some((ip) => (v.ips || []).includes(ip))) parent.set(find(v.fp), find(w.fp));
      }
      byKey.set(key, [...(byKey.get(key) || []), v]);
    }
    const groups = new Map();
    for (const v of visitors) groups.set(find(v.fp), [...(groups.get(find(v.fp)) || []), v]);
    const label = new Map();
    let n = 0;
    for (const v of visitors) {
      const root = find(v.fp);
      if (!label.has(root)) label.set(root, { id: "M" + ++n, size: groups.get(root).length });
    }
    return { of: (v) => label.get(find(v.fp)), count: label.size };
  }

  // Guestbook signatures by the visitor who left them, and each visitor's row, so the two lists point at each other.
  const signed = new Map();
  const rows = new Map();
  function show(fp) {
    const tr = rows.get(fp);
    if (!tr) return;
    tr.scrollIntoView({ block: "center" });
    tr.classList.add("hit");
    setTimeout(() => tr.classList.remove("hit"), 2000);
    const next = tr.nextElementSibling;
    if (!next || !next.classList.contains("open")) tr.click();
  }

  const IGNORE = "avi:v-ignore";
  const ignoring = () => { try { return localStorage.getItem(IGNORE) === "1"; } catch { return false; } };
  const paintIgnore = () => { $("#ignore").textContent = ignoring() ? "This device: ignored" : "Ignore this device"; };
  $("#ignore").onclick = () => { try { ignoring() ? localStorage.removeItem(IGNORE) : localStorage.setItem(IGNORE, "1"); } catch {} paintIgnore(); };
  paintIgnore();

  async function load() {
    const res = await fetch("/api/log/visitors", { credentials: "same-origin" });
    if (res.status === 401) { $("#msg").textContent = "Signed out. Sign in at /log/write on this device, then reload."; return; }
    if (!res.ok) { $("#msg").textContent = "Couldn't load (" + res.status + ")."; return; }
    const { totals, visitors } = await res.json();
    const m = machines(visitors);
    $("#totals").textContent = totals.visitors + " visitors · " + m.count + " machines · " + totals.visits + " visits";
    const body = $("#t tbody");
    body.replaceChildren();
    rows.clear();
    for (const v of visitors) {
      const tr = el("tr", null, "row");
      const machine = m.of(v);
      const cells = [[v.fp.slice(0, 10)], [machine.size > 1 ? machine.id + " ×" + machine.size : machine.id],
        [ago(v.last_seen)], [when(v.first_seen)], [v.visits], [v.place || "—"], [v.network || "—"],
        [device(v)], [v.gpu || "—", "wide"], [v.screen || "—"], [v.last_path || "/"], [v.ip]];
      for (const [text, cls] of cells) tr.append(el("td", text, cls));
      const signs = vpnSigns(v);
      if (signs.length) {
        const flag = el("span", "VPN?", "flag");
        flag.title = signs.join("\\n");
        tr.children[5].append(flag);
      }
      tr.title = new Date(v.last_seen).toString() + "\\nfp " + v.fp + (v.lsid ? "\\nlsid " + v.lsid : "");
      tr.onclick = () => toggle(tr, v);
      rows.set(v.fp, tr);
      if (signed.has(v.fp)) {
        const mark = el("span", "signed", "dim");
        mark.style.marginLeft = "6px";
        mark.title = signed.get(v.fp).map((e) => "\u201c" + e.line + "\u201d" + (e.name ? " \u2014 " + e.name : "")).join("\\n");
        tr.children[0].append(mark);
      }
      body.append(tr);
    }
    $("#msg").hidden = visitors.length > 0;
    $("#msg").textContent = "No visitors yet.";
    $("#t").hidden = visitors.length === 0;
  }

  async function toggle(tr, v) {
    const next = tr.nextElementSibling;
    if (next && next.classList.contains("open")) { next.remove(); return; }
    const open = el("tr", null, "open");
    const td = el("td");
    td.colSpan = 12;
    open.append(td);
    tr.after(open);
    td.append(el("div", "Loading…", "dim"));
    const res = await fetch("/api/log/visitors/" + v.fp, { credentials: "same-origin" });
    if (!res.ok) { td.replaceChildren(el("div", "Couldn't load (" + res.status + ").", "dim")); return; }
    const { data, visits } = await res.json();
    const del = el("button", "Forget this visitor");
    del.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm("Forget this visitor and their visits?")) return;
      const r = await fetch("/api/log/visitors/" + v.fp, { method: "DELETE", credentials: "same-origin" });
      if (r.ok) load();
    };
    const vt = el("table", null, "visits");
    for (const x of visits) {
      const r = el("tr");
      for (const t of [when(x.at), x.path || "/", x.place || "", x.ip, x.referrer || ""]) r.append(el("td", t));
      vt.append(r);
    }
    td.replaceChildren(
      el("div", "fp " + v.fp + (data.lsid ? "  ·  lsid " + data.lsid : "") + "  ·  addresses " + (v.ips || []).join(", "), "dim"),
      ...vpnSigns(v).map((t) => el("div", "VPN? " + t, "flag")),
      ...(signed.get(v.fp) || []).map((e) => el("div", "Signed the guestbook " + when(e.at) + (e.sure ? "" : " (guess)") + ": \u201c" + e.line + "\u201d" + (e.name ? " \u2014 " + e.name : ""))),
      el("div", visits.length + " visits", "dim"), vt, el("pre", JSON.stringify(data, null, 2)), del,
    );
  }

  // The globe's guestbook. Remove takes a signature off the globe and keeps it here; Put back returns it.
  async function book() {
    const res = await fetch("/api/log/guestbook", { credentials: "same-origin" });
    if (!res.ok) { $("#gbn").textContent = res.status === 401 ? "signed out" : "couldn't load (" + res.status + ")"; return; }
    const { entries } = await res.json();
    signed.clear();
    for (const e of entries) if (e.visitor) signed.set(e.visitor, [...(signed.get(e.visitor) || []), e]);
    const shown = entries.filter((e) => e.visible).length;
    $("#gbn").textContent = shown + " on the globe" + (entries.length > shown ? " · " + (entries.length - shown) + " removed" : "");
    const body = $("#gb tbody");
    body.replaceChildren();
    for (const e of entries) {
      const tr = el("tr", null, e.visible ? "" : "off");
      const where = Math.abs(e.lat).toFixed(1) + (e.lat < 0 ? "°S " : "°N ") + Math.abs(e.lon).toFixed(1) + (e.lon < 0 ? "°W" : "°E");
      tr.append(el("td", when(e.at)), el("td", e.name || "—", "who"), el("td", e.line, "wide"), el("td", where, "where"));
      const who = el("td", e.visitor ? null : "—");
      if (e.visitor) {
        const a = el("a", (e.sure ? "" : "~") + e.visitor.slice(0, 10), "fp");
        a.title = e.sure ? "signed from this visitor's browser" : "guess: a visit from the same address within the hour";
        a.onclick = () => show(e.visitor);
        who.append(a);
      }
      tr.append(who);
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
    if (!entries.length) $("#gbn").textContent = "nobody has signed yet";
  }

  // The book first, so the visitors' rows can be marked with what they signed.
  const all = () => book().catch(() => { $("#gbn").textContent = "couldn't load"; })
    .then(load).catch(() => { $("#msg").textContent = "Couldn't load."; });
  $("#reload").onclick = all;
  all();
})();
</script>
</body></html>`;
