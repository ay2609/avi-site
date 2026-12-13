/**
 * The globe: Press Time's engraving with the ranges raised in the same ink, 60 000 cell towers, and a network of 180
 * cities with packets running over it; College Park and the reader (placed by their time zone) in violet, with the
 * shortest path between them. Ported from the lab's hybrid (lab/hybrid/NOTES.md) onto raw WebGL2: four draws a frame.
 *
 * It lives in two places, one canvas and one context for the life of the page. On the front page (the tile) it
 * turns under a drag and is otherwise a link, so the wheel stays the page's and only the biggest dozen cities are
 * marked. Open (/globe, the stage) the wheel shifts the projection, round (dark) to flat (paper), and the theme
 * flips with it at halfway; pinch, ctrl + wheel or + − 0 zoom; a double-click steps in; cities carry labels and a
 * hover (or a tap) tells how far a city is from College Park in light-in-fibre milliseconds.
 *
 * It draws only when something moves: 30 frames a second while packets run, none when motion is reduced, off
 * screen, under another article or in a hidden tab.
 */
import { LABEL } from "@/components/furniture";
import { getBend, getTheme, onBendRequest, onTheme, saveBend, setBend } from "@/lib/theme/light";

import { createControls } from "./controls";
import { RAD, km } from "./math";
import { FIBRE_KMS, createNet, type Net, type NetData } from "./net";
import { createStage } from "./stage";
import { createSurface } from "./surface";
import { createTowers, type Towers } from "./towers";
import type { Projected } from "./camera";

const DATA = "/globe";
const CP = { lat: 38.99, lon: -76.94 }; // College Park, node 0 of the network
const WHEEL_SPAN = 700; // px of wheel over the whole shift, 0…1
const ZOOM_MIN = 1, ZOOM_MAX = 4;

export type GlobeOptions = {
  /** "always": the stage's ways whatever the layer says (a full-screen presentation). */
  interaction: "hover" | "always";
  /** False holds the network's clock (and so the packets) still, as reduced motion does. */
  live?: boolean;
  /** The sun at this time (ms since the epoch); null follows the clock. */
  time?: number | null;
  /** The reader's zone, instead of the browser's. */
  zone?: string;
};

type Label = ReturnType<typeof makeLabel>;

/** A positioned label; place() writes the DOM only when something changed. */
function makeLabel(parent: HTMLElement, kind: "city" | "violet" | "caption") {
  const e = document.createElement("div");
  e.className = `${LABEL} pointer-events-none absolute left-0 top-0 whitespace-nowrap ${
    kind === "caption" ? "text-bone" : ""}`;
  e.style.textShadow = "0 0 3px var(--ink), 0 0 3px var(--ink), 0 0 6px var(--ink)";
  if (kind === "violet") e.style.color = "var(--second)";
  parent.appendChild(e);
  let x = NaN, y = NaN, side = "", shown = true, op = -1, text = "";
  const L = {
    text(t: string) {
      if (t !== text) e.textContent = text = t;
    },
    place(px: number, py: number, s: string, on: boolean, opacity: number) {
      on = on && opacity > 0.02;
      if (on !== shown) e.style.display = (shown = on) ? "" : "none";
      if (!on) return;
      px = Math.round(px);
      py = Math.round(py);
      if (s !== side) {
        side = s;
        const dx = s === "l" ? "calc(-100% - 11px)" : s === "a" ? "-50%" : "11px";
        const dy = s === "a" ? "calc(-100% - 10px)" : "-50%";
        e.style.transform = `translate(${dx}, ${dy})`;
      }
      if (px !== x || py !== y) {
        x = px;
        y = py;
        e.style.translate = `${px}px ${py}px`;
      }
      const o = Math.round(opacity * 20) / 20;
      if (o !== op) e.style.opacity = String((op = o));
    },
    hide() {
      if (shown) {
        e.style.display = "none";
        shown = false;
      }
    },
    get width() {
      return text.length * 7.7;
    },
  };
  L.hide();
  return L;
}

export function createGlobe(host: HTMLElement, opts: GlobeOptions) {
  const live = opts.live ?? true;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  canvas.setAttribute("aria-hidden", "true");
  const over = document.createElement("div");
  over.className = "pointer-events-none absolute inset-0 overflow-hidden";
  over.setAttribute("aria-hidden", "true");
  host.append(canvas, over);

  const stage = createStage(canvas, { lat: 40, lon: -20, blend: getBend(), time: opts.time ?? null });
  const cam = stage.camera, layer = host.closest<HTMLElement>("[data-layer]");
  const t0 = performance.now();
  const S = { clock: 37, stage: false, zoomGoal: 1, timer: 0, lastFrame: 0, first: false, disposed: false,
    relabel: false };
  const surface = createSurface(stage);
  let net: Net | null = null, towers: Towers | null = null;
  stage.add(surface);
  stage.add({ draw: () => towers?.draw() });
  stage.add({ draw: () => net?.draw() });
  const running = () => live && !stage.reduced;
  const cityL = Array.from({ length: 6 }, () => makeLabel(over, "city"));
  const cpL = makeLabel(over, "violet"), youL = makeLabel(over, "violet"), capL = makeLabel(over, "caption");
  cpL.text("College Park");
  const all: Label[] = [...cityL, cpL, youL, capL];

  // ---- the reader, from the time zone: tz.json maps a zone to its lat, lon ----
  const reader = { known: false, lat: NaN, lon: NaN, city: "" };
  const readerReady = (async () => {
    let zone = opts.zone;
    try {
      zone ??= Intl.DateTimeFormat().resolvedOptions().timeZone;
      new Intl.DateTimeFormat("en", { timeZone: zone });
    } catch {
      zone = "UTC";
    }
    let at: number[] | null = null;
    try {
      at = (await (await fetch(`${DATA}/tz.json`)).json())[zone!] ?? null;
    } catch {
      at = null;
    }
    if (!at || !at.every(Number.isFinite)) return;
    [reader.lat, reader.lon] = at;
    reader.city = zone!.split("/").pop()!.replace(/_/g, " ");
    reader.known = true;
    youL.text(`You · ${reader.city}`);
    // Within ~800 km of College Park the two violet marks sit together: one label for both.
    if (km(reader.lat, reader.lon, CP.lat, CP.lon) < 800) cpL.text("College Park · You");
    S.relabel = true;
    stage.requestFrame();
  })();

  // ---- data: the tile's field first; the network and the towers after the first paint ----
  surface.load(`${DATA}/relief-1024.webp`).catch(() => {});
  async function loadNet() {
    try {
      const data = (await (await fetch(`${DATA}/net-cities.json`)).json()) as NetData;
      if (S.disposed) return;
      net = createNet(stage, data);
      net.st.tile = !S.stage;
      await readerReady;
      if (S.disposed) return;
      if (reader.known) net.setReader(reader.lat, reader.lon);
      seen.lat = NaN;
      stage.requestFrame();
    } catch {
      net = null; // the globe stands without it
    }
  }
  async function loadTowers() {
    try {
      const r = await fetch(`${DATA}/towers-points.bin`);
      if (!r.ok) throw new Error(String(r.status));
      const bin = await r.arrayBuffer();
      if (S.disposed) return;
      towers = createTowers(stage, bin);
      towers.st.tile = !S.stage;
      towers.st.pings = live;
    } catch {
      towers = null; // the page works without them
    }
    stage.requestFrame();
  }

  // ---- the two places: the tile in the page, or open on the stage ----
  const controls = createControls(stage, canvas, { pinch: () => S.stage, zoomBy: (f) => zoomBy(f) });
  function zoomTo(z: number, ease = 0) {
    z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (z === S.zoomGoal) return;
    stage.setZoom((S.zoomGoal = z), ease);
  }
  const zoomBy = (f: number, ease = 0) => zoomTo(S.zoomGoal * f, ease);
  const isOpen = () => opts.interaction === "always" || !layer || layer.dataset.open === "true";
  function setMode() {
    const open = isOpen();
    stage.setCovered(layer?.dataset.covered === "true");
    if (open === S.stage) return;
    S.stage = open;
    canvas.style.touchAction = open ? "none" : "pan-y";
    if (net) net.st.tile = !open;
    if (towers) towers.st.tile = !open;
    if (open) {
      if (surface.width < 2048) surface.load(`${DATA}/relief-2048.webp`).catch(() => {});
    } else {
      zoomTo(1, 0.25);
      net?.setHover(-1);
    }
    seen.lat = NaN;
    stage.requestFrame();
  }
  const mo = new MutationObserver(setMode);
  if (layer) mo.observe(layer, { attributes: true, attributeFilter: ["data-open", "data-covered"] });

  // ---- the wheel shifts the projection on the stage; ctrl + wheel (a trackpad pinch) zooms ----
  function onWheel(e: WheelEvent) {
    if (!S.stage) return; // on the page the wheel scrolls the page
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoomBy(Math.exp(-dy * 0.01));
      return;
    }
    if (!dy || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const t = stage.blendTarget;
    // reduced motion: one notch is the switch, no animation; otherwise the blend follows the wheel, smoothed
    const nt = stage.reduced ? (dy > 0 ? 1 : 0) : Math.max(0, Math.min(1, t + dy / WHEEL_SPAN));
    if (nt === t) return; // at the end of its range the wheel is the page's again
    e.preventDefault();
    stage.setBlend(nt, stage.reduced);
    saveBend(nt);
  }
  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (!S.stage || e.metaKey || e.ctrlKey || e.altKey) return;
    if (t && (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
    if (e.key === "+" || e.key === "=") zoomBy(1.25, 0.25);
    else if (e.key === "-" || e.key === "_") zoomBy(1 / 1.25, 0.25);
    else if (e.key === "0") zoomTo(1, 0.25);
    else if (e.key === " ") { // Space holds the idle turn, and lets it go again
      e.preventDefault();
      spin.paused = !spin.paused;
    }
  }
  function onDblClick(e: MouseEvent) {
    if (!S.stage) return;
    if (e.shiftKey) return zoomTo(1);
    const r = canvas.getBoundingClientRect();
    const p = cam.pick(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    if (p) { // half-way to the point under the pointer, then a step in
      cam.lon += (((((p.lon - cam.lon / RAD + 540) % 360) + 360) % 360) - 180) * RAD * 0.5;
      cam.lat += (p.lat * RAD - cam.lat) * 0.5;
    }
    zoomBy(1.6);
    stage.requestFrame();
  }

  // ---- the theme rides on the projection: colours follow the blend, the page's theme flips at 0.5 ----
  let lightNow = NaN, bendSent = stage.blend;
  function tieTheme() {
    const b = stage.blend;
    // The colours cross over a narrow band round 0.5 (a straight mix of dark and paper passes through a flat grey
    // where the ink is lost), and a globe left resting inside the band settles to its side.
    let l = Math.max(0, Math.min(1, (b - 0.42) / 0.16));
    l *= l * (3 - 2 * l);
    if (b === stage.blendTarget && l > 0 && l < 1) l = b >= 0.5 ? 1 : 0;
    if (l !== lightNow) stage.setLight((lightNow = l));
    if (b !== bendSent) setBend((bendSent = b));
  }
  stage.setLight((lightNow = stage.blend >= 0.5 ? 1 : 0));
  stage.setBlend(stage.blend, true);
  const offBend = onBendRequest((to) => stage.setBlend(to, stage.reduced));
  // Should the theme change by another way, the globe goes to its side.
  const offTheme = onTheme(() => {
    const light = getTheme() === "light";
    if (stage.blendTarget >= 0.5 !== light) stage.setBlend(light ? 1 : 0, stage.reduced);
  });

  // ---- labels and the hover caption, on the stage: recomputed only when the camera moved or the hover changed ----
  const seen = { blend: NaN, lat: NaN, lon: NaN, zoom: NaN, w: 0, h: 0, hover: -2, pick: -1e9, stage: false };
  const pt: Projected = { x: 0, y: 0, visible: false }, cdir = [0, 0, 0];
  const chosen = new Int32Array(6).fill(-1), score = new Float32Array(256), placed = new Float32Array(96);
  const top12 = new Int32Array(12).fill(-1);
  // A press, and whether it began on the page's globe (`tile`) and has since moved past a click's slop.
  let down: { x: number; y: number; tile: boolean; moved: boolean } | null = null;
  const facingOf = (lat: number, lon: number) => {
    const a = lat * RAD, b = lon * RAD, c = Math.cos(a);
    return c * Math.cos(b) * cdir[0] + Math.sin(a) * cdir[1] - c * Math.sin(b) * cdir[2];
  };
  function centreDir() {
    const c = Math.cos(cam.lat);
    cdir[0] = c * Math.cos(cam.lon);
    cdir[1] = Math.sin(cam.lat);
    cdir[2] = -c * Math.sin(cam.lon);
  }
  const fadeOf = (f: number) => Math.max(0, Math.min(1, (f - 0.2) / 0.25));
  // A label goes right of its marker, left where the right has no room, above where neither has; it never leaves
  // the globe's square (4 px in from its edges): fitX/fitY move the anchor in so the box stays inside.
  const EDGE = 4;
  const sideOf = (x: number, w: number) =>
    x + 11 + w <= cam.width - EDGE ? "r" : x - 11 - w >= EDGE ? "l" : "a";
  const fitX = (x: number, w: number, side: string) =>
    side === "a" ? Math.max(EDGE + w / 2, Math.min(cam.width - EDGE - w / 2, x))
      : side === "r" ? Math.max(EDGE - 11, Math.min(cam.width - EDGE - 11 - w, x))
        : Math.min(cam.width - EDGE + 11, Math.max(EDGE + 11 + w, x));
  const fitY = (y: number, side: string) =>
    side === "a" ? Math.max(EDGE + 26, Math.min(cam.height - EDGE, y))
      : Math.max(EDGE + 8, Math.min(cam.height - EDGE - 8, y));
  const nearCp = () => km(reader.lat, reader.lon, CP.lat, CP.lon) < 800;
  /** Places a label beside its marker, inside the square. */
  const put = (L: Label, x: number, y: number, on: boolean, opacity: number, side = sideOf(x, L.width)) =>
    L.place(fitX(x, L.width, side), fitY(y, side), side, on, opacity);
  // a label's box (CSS px): to the right of its marker, to the left near the right edge, above for "a"
  const box = (x: number, y: number, w: number, side: string, out: number[]) => {
    x = fitX(x, w, side);
    y = fitY(y, side);
    const x0 = side === "l" ? x - 11 - w : side === "a" ? x - w / 2 : x + 11;
    const y0 = side === "a" ? y - 10 - 16 : y - 8;
    out[0] = x0 - 6; out[1] = x0 + w + 6; out[2] = y0 - 3; out[3] = y0 + 19;
    return out;
  };
  const r4 = [0, 0, 0, 0];

  /** The handful: big cities near the centre, clear of each other and of the violet two. */
  function pickLabels(n: Net) {
    const nodes = n.data.nodes, names = n.data.names, count = nodes.length;
    let np = 0;
    const keep = (r: number[]) => {
      placed[np++] = r[0]; placed[np++] = r[1]; placed[np++] = r[2]; placed[np++] = r[3];
    };
    const mark = (x: number, y: number) => keep([x - 12, x + 12, y - 12, y + 12]); // the violet rings themselves
    if (cam.project(CP.lat, CP.lon, 0, pt).visible) {
      mark(pt.x, pt.y);
      keep(box(pt.x, pt.y, cpL.width, sideOf(pt.x, cpL.width), r4));
    }
    if (reader.known && cam.project(reader.lat, reader.lon, 0, pt).visible) {
      mark(pt.x, pt.y);
      if (!nearCp()) keep(box(pt.x, pt.y, youL.width, sideOf(pt.x, youL.width), r4));
    }
    for (let i = 0; i < count; i++) {
      const f = facingOf(nodes[i][0], nodes[i][1]);
      score[i] = nodes[i][3] & 2 || f < 0.45 ? -1 : (nodes[i][2] - 180) / 20 + 2.5 * f;
    }
    for (let k = 0; k < chosen.length; k++) {
      chosen[k] = -1;
      for (;;) {
        let best = -1;
        for (let i = 0; i < count; i++) if (score[i] > 0 && (best < 0 || score[i] > score[best])) best = i;
        if (best < 0) break;
        score[best] = -1;
        if (!cam.project(nodes[best][0], nodes[best][1], 0, pt).visible) continue;
        let ok = pt.x > 30 && pt.x < cam.width - 30 && pt.y > 40 && pt.y < cam.height - 40;
        const w = names[best].length * 7.7, r = box(pt.x, pt.y, w, sideOf(pt.x, w), r4);
        // clear of the labels already placed, its box and its marker both
        const mx = pt.x, my = pt.y;
        for (let j = 0; ok && j < np; j += 4) {
          ok = (r[1] < placed[j] || r[0] > placed[j + 1] || r[3] < placed[j + 2] || r[2] > placed[j + 3]) &&
            (mx < placed[j] - 8 || mx > placed[j + 1] + 8 || my < placed[j + 2] - 8 || my > placed[j + 3] + 8);
        }
        if (!ok) continue;
        keep(r);
        chosen[k] = best;
        cityL[k].text(names[best]);
        break;
      }
    }
    n.setLabelled(chosen);
  }
  /** The tile marks the dozen biggest cities that face the camera. */
  function pickTop(n: Net) {
    top12.fill(-1);
    const nodes = n.data.nodes;
    for (let k = 0; k < 12; k++) {
      let best = -1, bs = -1e9;
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i][3] & 2 || top12.indexOf(i) >= 0 || facingOf(nodes[i][0], nodes[i][1]) < 0.3) continue;
        if (nodes[i][2] > bs) {
          bs = nodes[i][2];
          best = i;
        }
      }
      top12[k] = best;
    }
    n.setTop(top12);
  }
  function placeLabels() {
    // Shifting projection, or the tile: the labels wait, and come back when it settles on the stage.
    if (!S.stage || stage.blend !== stage.blendTarget) {
      if (seen.blend !== -1) {
        for (const l of all) l.hide();
        seen.blend = -1;
      }
      if (S.stage) return;
    }
    const moved = (S.stage && seen.blend !== stage.blend) || cam.lat !== seen.lat || cam.lon !== seen.lon ||
      cam.zoom !== seen.zoom || cam.width !== seen.w || cam.height !== seen.h || seen.stage !== S.stage || S.relabel;
    S.relabel = false;
    const hov = net ? net.st.hover : -1;
    if (!moved && hov === seen.hover) return;
    seen.lat = cam.lat; seen.lon = cam.lon; seen.zoom = cam.zoom; seen.w = cam.width; seen.h = cam.height;
    seen.hover = hov; seen.stage = S.stage;
    centreDir();
    if (!S.stage) {
      if (net) pickTop(net);
      return;
    }
    seen.blend = stage.blend;
    if (net) {
      const now = performance.now();
      if (!down && now - seen.pick > 200) {
        seen.pick = now;
        pickLabels(net);
      }
      const nodes = net.data.nodes;
      for (let k = 0; k < cityL.length; k++) {
        const i = chosen[k];
        if (i < 0 || i === hov) {
          cityL[k].hide();
          continue;
        }
        cam.project(nodes[i][0], nodes[i][1], 0, pt);
        put(cityL[k], pt.x, pt.y, pt.visible, fadeOf(facingOf(nodes[i][0], nodes[i][1])));
      }
    }
    cam.project(CP.lat, CP.lon, 0, pt);
    const capOnCp = hov === 0 || (nearCp() && hov === net?.data.nodes.length); // its caption says it instead
    put(cpL, pt.x, pt.y, pt.visible && !capOnCp, fadeOf(facingOf(CP.lat, CP.lon)));
    if (reader.known && !nearCp()) {
      cam.project(reader.lat, reader.lon, 0, pt);
      put(youL, pt.x, pt.y, pt.visible && hov !== net?.data.nodes.length, fadeOf(facingOf(reader.lat, reader.lon)));
    } else youL.hide();
    if (net && hov >= 0) {
      const nodes = net.data.nodes, isYou = hov === nodes.length;
      cam.project(isYou ? reader.lat : nodes[hov][0], isYou ? reader.lon : nodes[hov][1], 0, pt);
      put(capL, pt.x, pt.y, pt.visible, 1, "a");
    } else capL.hide();
  }
  function hoverAt(x: number, y: number) {
    if (!net) return;
    const nodes = net.data.nodes, n = nodes.length;
    let best = -1, bd = 14 * 14;
    centreDir();
    for (let i = 0; i <= n; i++) {
      if (i === n && !reader.known) break;
      const lat = i === n ? reader.lat : nodes[i][0], lon = i === n ? reader.lon : nodes[i][1];
      if (facingOf(lat, lon) < 0.15 || !cam.project(lat, lon, 0, pt).visible) continue;
      const d = (pt.x - x) ** 2 + (pt.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best === net.st.hover) return;
    if (best >= 0) {
      const isYou = best === n, lat = isYou ? reader.lat : nodes[best][0], lon = isYou ? reader.lon : nodes[best][1];
      const name = isYou ? `You · ${reader.city}` : net.data.names[best];
      const ms = (km(lat, lon, CP.lat, CP.lon) / FIBRE_KMS) * 1000;
      capL.text(best === 0 ? "College Park · 0.0 ms · home" : `${name} · ${ms.toFixed(1)} ms to College Park`);
    }
    net.setHover(best);
  }
  const local = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    // The layer may fly scaled: CSS px of the canvas's own box.
    return [((e.clientX - r.left) / r.width) * cam.width, ((e.clientY - r.top) / r.height) * cam.height];
  };
  function onDown(e: PointerEvent) {
    down = { x: e.clientX, y: e.clientY, tile: !S.stage, moved: false };
  }
  function onUp(e: PointerEvent) {
    if (S.stage && down && e.pointerType !== "mouse" && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) {
      const [x, y] = local(e);
      hoverAt(x, y); // a tap shows the caption
    }
    down = null;
    seen.lat = NaN; // pick the labels again where the drag left the globe
    stage.requestFrame();
  }
  /** Where a resting mouse is over the open globe (canvas CSS px): the turn carries cities under it. */
  let pointer: [number, number] | null = null;
  function onMove(e: PointerEvent) {
    if (down && !down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 8) down.moved = true;
    if (e.pointerType !== "mouse" || !S.stage) return;
    if (e.buttons) {
      pointer = null;
      return net?.setHover(-1);
    }
    pointer = local(e) as [number, number];
    hoverAt(pointer[0], pointer[1]);
  }
  const onLeave = () => {
    pointer = null;
    net?.setHover(-1);
  };

  S.stage = !isOpen(); // so that setMode applies the first mode in full
  setMode();

  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("dblclick", onDblClick);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  addEventListener("keydown", onKey);

  // ---- the driver: 30 fps while packets run, nothing while calm ----
  // The next frame is asked for 26 ms after the last one started: past the 16.7 ms vsync, before the 33.3 ms one,
  // so 60 Hz and 120 Hz displays both draw at 30 fps.
  const SPIN = 0.12, SPIN_RESUME_MS = 1000; // rad/s (the first globe's .002 a frame at 60), and the beat before it
  const spin = { v: SPIN, held: -1e9, paused: false };
  const tick = () => {
    const wait = S.lastFrame + 26 - performance.now();
    S.timer = wait > 1 ? window.setTimeout(tick, wait) : (stage.requestFrame(), 0);
  };
  const offFrame = stage.on("frame", (frame) => {
    if (!S.first) {
      S.first = true;
      setTimeout(loadNet, 0);
      setTimeout(loadTowers, 0);
    }
    S.clock = running() ? (frame.now - t0) / 1000 : 37;
    if (net) {
      net.st.clock = S.clock;
      net.st.packets = running();
    }
    // The idle turn, as the first globe had it: stops under a drag, back a second after, eased in. It no longer stops
    // for a hovered city (Dec 13): the city under a still mouse is picked again as the turn carries it away.
    // A press on the page's globe is a click that opens it until it moves, so it leaves the turn going (it stopped
    // the turn for the whole opening, Dec 13); on the stage a press catches the globe at once.
    const grabbed = down ? !down.tile || down.moved : controls.dragging;
    const dts = Math.min(0.1, Math.max(0, (frame.now - S.lastFrame) / 1000));
    if (spin.paused || grabbed) {
      spin.v = 0;
      spin.held = frame.now;
    } else if (running() && frame.now - spin.held > SPIN_RESUME_MS) {
      spin.v += (SPIN - spin.v) * Math.min(1, dts * 0.6);
      cam.lon -= spin.v * dts;
      if (!S.stage) pointer = null;
      else if (pointer && spin.v) hoverAt(pointer[0], pointer[1]);
    }
    tieTheme();
    placeLabels();
    S.lastFrame = frame.now;
    if (running() && net && !S.timer) S.timer = window.setTimeout(tick, Math.max(0, S.lastFrame + 26 - performance.now()));
  });
  const sunTimer = live ? window.setInterval(() => stage.requestFrame(), 60000) : 0; // the sun moves by the minute

  const api = {
    stage, reader,
    get stats() { return stage.stats; },
    get net() { return net; },
    get towers() { return towers; },
    get mode() { return S.stage ? "stage" : "tile"; },
    get dragging() { return controls.dragging; },
    dispose() {
      S.disposed = true;
      clearTimeout(S.timer);
      clearInterval(sunTimer);
      mo.disconnect();
      offBend();
      offTheme();
      offFrame();
      controls.dispose();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      removeEventListener("keydown", onKey);
      net?.dispose();
      towers?.dispose();
      stage.dispose();
      canvas.remove();
      over.remove();
      const w = window as unknown as { __globe?: unknown };
      if (w.__globe === api) delete w.__globe;
    },
  };
  (window as unknown as { __globe?: unknown }).__globe = api;
  stage.requestFrame();
  return api;
}
