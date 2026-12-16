/**
 * The globe: Press Time's engraving with the ranges raised in the same ink, 60 000 cell towers, and a network of 180
 * cities with packets running over it; College Park and the reader (placed by their time zone) in violet, with the
 * shortest path between them. Ported from the lab's hybrid (lab/hybrid/NOTES.md) onto raw WebGL2: four draws a frame.
 *
 * It lives in two places, one canvas and one context for the life of the page. On the front page (the tile) it
 * turns under a drag and is otherwise a link, so the wheel stays the page's and only the biggest dozen cities are
 * marked. Open (/globe, the stage) the wheel shifts the projection, round (dark) to flat (paper), and the theme
 * flips with it at halfway; pinch, ctrl + wheel or + − 0 zoom; a double-click steps in; cities carry labels and a
 * hover (or a tap) tells how far a city is from College Park in light-in-fibre milliseconds. Open, it is also the
 * guestbook, and the globe is all there is of it: a click on it sets a mark and a line is typed there; each
 * signature is a dot (marks.ts), and they read themselves out one at a time as the globe turns, each in a waypoint's box.
 *
 * It draws only when something moves: 30 frames a second while packets run, none when motion is reduced, off
 * screen, under another article or in a hidden tab.
 */
import { LABEL } from "@/components/furniture";
import { getTheme, onBendRequest, onTheme, saveBend, setBend, startBend } from "@/lib/theme/light";

import { createControls } from "./controls";
import {
  getGuestbook,
  hasSigned,
  isOwner,
  loadGuestbook,
  lookAt,
  onGuestbook,
  removeSignature,
  signGuestbook,
  turnOffset,
  type Signature,
} from "./guestbook";
import { createMarks } from "./marks";
import { RAD, km } from "./math";
import { FIBRE_KMS, createNet, type Net, type NetData } from "./net";
import { createStage } from "./stage";
import { createSurface } from "./surface";
import { createTowers, type Towers } from "./towers";
import { END_MARK_PATH } from "@/lib/icon/end-mark";
import { STAMP_VIEW, stampPath } from "@/lib/stamp/stamp";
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

const REACH = 22; // how far the waypoint's line runs from its dot, each way, CSS px

/**
 * A waypoint, as a game has them: a hairline out from the dot on the globe to a filled box that holds the words. The
 * box stands up and to the right of the dot, or wherever there is room for it.
 */
function makeTag(parent: HTMLElement, box: HTMLElement) {
  const e = document.createElement("div"), lead = document.createElement("div");
  e.className = "pointer-events-none absolute left-0 top-0 opacity-0 transition-opacity duration-300 motion-reduce:transition-none";
  lead.className = "absolute left-0 top-0 h-px origin-left bg-bone";
  lead.style.width = `${(REACH * Math.SQRT2).toFixed(1)}px`;
  box.classList.add("absolute", "bg-bone", "text-ink");
  e.append(lead, box);
  parent.appendChild(e);
  let at = "", side = "";
  return {
    e,
    /** The dot's place on the screen, and the box's size: the tag follows the dot and keeps inside the frame. */
    place(px: number, py: number, w: number, h: number, boxW: number, boxH: number) {
      const right = px + REACH + w <= boxW - 4 || px - REACH - w < 4, up = py - REACH - h >= 4 || py + REACH + h > boxH - 4;
      const to = `${Math.round(px)}px ${Math.round(py)}px`, now = `${right}${up}`;
      if (to !== at) e.style.translate = at = to;
      if (now === side) return;
      side = now;
      lead.style.rotate = `${right ? (up ? -45 : 45) : up ? -135 : 135}deg`;
      box.style.left = right ? `${REACH}px` : "";
      box.style.right = right ? "" : `${REACH}px`;
      box.style.bottom = up ? `${REACH}px` : "";
      box.style.top = up ? "" : `${REACH}px`;
    },
  };
}

/**
 * A signer's stamp, set like the end mark (components/EndMark.tsx): on the line, in the words' colour, `size` square;
 * `openings` draws it inverted, the openings filled and no copper. The owner's own signatures have the code "end": the
 * site's end mark itself, the copper the stamps are modelled on (its first ring is the square of copper).
 */
function stampSvg(code: string, size: string, openings = false): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
  svg.setAttribute("viewBox", `0 0 ${STAMP_VIEW} ${STAMP_VIEW}`);
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("fill-rule", "evenodd");
  svg.setAttribute("aria-hidden", "true");
  svg.style.display = "inline-block";
  svg.style.verticalAlign = "-0.08em";
  const end = code === "end", d = end ? (openings ? END_MARK_PATH.slice(END_MARK_PATH.indexOf("Z") + 1) : END_MARK_PATH) : "";
  path.setAttribute("d", end ? d : stampPath(code, openings));
  svg.append(path);
  return svg;
}

const SMALL = "font-mono-ui text-[10px] uppercase tracking-[0.18em] leading-[1.5]";

/**
 * A signature read out at its mark: the line, and under it, small, who left it and their stamp. With a mouse the box
 * can be pointed at (only while it shows): `on.enter` and `on.leave` say so.
 */
function makeNote(parent: HTMLElement, on: { enter: (e: PointerEvent) => void; leave: () => void }) {
  const box = document.createElement("div"), line = document.createElement("div"), by = document.createElement("div");
  box.className = "w-max max-w-[min(240px,62vw)] px-2.5 py-2";
  line.className = "font-text-ui text-[15px] leading-[1.3] [overflow-wrap:anywhere]";
  by.className = `${SMALL} mt-1.5 opacity-60`;
  box.append(line, by);
  const tag = makeTag(parent, box);
  const pointable = matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (pointable) {
    box.addEventListener("pointerenter", on.enter);
    box.addEventListener("pointerleave", on.leave);
  }
  const reach = (yes: boolean) => pointable && (box.style.pointerEvents = yes ? "auto" : "");
  let shown = false, w = 0, h = 0;
  return {
    set(text: string, name: string, stamp: string) {
      line.textContent = text;
      // The signer's stamp stands after their name, a little under the line's size, or alone where there's no name.
      by.textContent = name;
      if (stamp) by.append(name ? " " : "", stampSvg(stamp, "9px"));
      by.style.display = name || stamp ? "" : "none";
      w = 0;
    },
    /** Fades in at its mark and follows it; off, it fades where it stood. */
    place(px: number, py: number, on: boolean, boxW: number, boxH: number) {
      if (on !== shown) {
        tag.e.style.opacity = (shown = on) ? "1" : "0";
        reach(on);
      }
      if (!on) return;
      if (!w) {
        w = box.offsetWidth;
        h = box.offsetHeight;
      }
      tag.place(px, py, w, h, boxW, boxH);
    },
    hide() {
      if (shown) tag.e.style.opacity = "0";
      shown = false;
      reach(false);
    },
    /** Whether a point on the screen (client px) is on the box. */
    contains(x: number, y: number) {
      const r = box.getBoundingClientRect();
      return shown && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    },
  };
}

/**
 * While a note shows, its signer's stamp stands large in the page's left margin (the band left of the stage's box,
 * or of `frame` without one), centred in it, inverted (the openings drawn, no copper), and under it, small, when it was stamped.
 * It fades in and out; nothing else. Not where that margin is too narrow to hold it.
 */
function makeMargin(frame: HTMLElement) {
  const e = document.createElement("div"), mark = document.createElement("div"), when = document.createElement("div");
  e.className = "pointer-events-none fixed z-40 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center text-center " +
    "text-bone opacity-0 transition-opacity duration-300 ease-out motion-reduce:transition-none";
  when.className = `${SMALL} mt-3 opacity-60`;
  e.append(mark, when);
  document.body.appendChild(e);
  const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  // Placed and sized from the frame each time it shows and whenever the frame changes size (a window resize), so it
  // stays centred in the margin, as big as the margin allows, and goes when the margin gets too narrow for it.
  let showing: { stamp: string; at: number } | null = null, key = "";
  // The stage's own box (Stage.tsx sets it on the chrome as --sx --sy --sw --sh) is where the globe lands; the canvas
  // is still flying there from its tile when the first note shows, so it's only the fallback.
  const chrome = () => document.querySelector<HTMLElement>("[data-stage-chrome]");
  function box() {
    const st = chrome()?.style, v = (k: string) => parseFloat(st?.getPropertyValue(k) ?? "");
    const left = v("--sx"), top = v("--sy"), height = v("--sh");
    if (left > 0 && height > 0) return { left, top, height };
    return frame.getBoundingClientRect();
  }
  function fit() {
    const r = box();
    if (!showing || r.left < 140) return void (e.style.opacity = "0");
    e.style.left = `${r.left / 2}px`;
    e.style.top = `${r.top + r.height / 2}px`;
    e.style.maxWidth = `${r.left - 32}px`;
    const size = `${Math.min(160, r.left - 64)}px`, svg = mark.firstElementChild;
    svg?.setAttribute("width", size);
    svg?.setAttribute("height", size);
    e.style.opacity = "1";
  }
  const ro = new ResizeObserver(() => fit());
  ro.observe(frame);
  window.addEventListener("resize", fit);
  // And again whenever the stage's box is set (an open, a resize the stage answers).
  const mo = new MutationObserver(() => fit());
  const watch = () => {
    const c = chrome();
    if (c) mo.observe(c, { attributes: true, attributeFilter: ["style"] });
    return !!c;
  };
  if (!watch()) requestAnimationFrame(watch);
  return {
    show(stamp: string, at: number) {
      if (key === `${stamp}:${at}`) return;
      key = `${stamp}:${at}`;
      showing = { stamp, at };
      mark.replaceChildren(stampSvg(stamp, "160px", true));
      when.textContent = `Stamped ${fmt.format(at)}`;
      fit();
    },
    hide() {
      if (!showing) return;
      showing = null;
      key = "";
      e.style.opacity = "0";
    },
    remove() {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", fit);
      e.remove();
    },
  };
}

const MAX_NAME = 40, MAX_LINE = 140, FIELD_W = 220;
const NAME_PLEASE = "Your name, please";

/**
 * The guestbook's one field, in the waypoint's box at the mark just set: a line, Enter, then a name, Enter, and it is
 * signed (a name is needed: Enter without one only asks for it). Backspace on an empty name goes back to the line; Esc, or leaving it empty, takes the mark away. Its
 * keys stay its own (the stage closes on Esc, the page listens for typed words). A hidden twin catches robots.
 */
function makeField(parent: HTMLElement, on: { sign: (line: string, name: string, trap: string) => void; cancel: () => void }) {
  const box = document.createElement("div");
  box.className = "px-2.5 py-2";
  box.style.width = `${FIELD_W}px`;
  const input = document.createElement("input"), trap = document.createElement("input"), says = document.createElement("div");
  input.className = "pointer-events-auto block w-full border-0 bg-transparent p-0 font-text-ui text-[16px] leading-[1.3] " +
    "text-ink caret-ink outline-none placeholder:text-ink placeholder:opacity-45";
  input.autocomplete = "off";
  input.spellcheck = false;
  trap.name = "website";
  trap.tabIndex = -1;
  trap.autocomplete = "off";
  trap.className = "hidden";
  trap.setAttribute("aria-hidden", "true");
  says.className = `${SMALL} mt-1.5 empty:hidden`;
  says.setAttribute("role", "status");
  box.append(input, trap, says);
  const tag = makeTag(parent, box), e = tag.e;
  e.classList.remove("transition-opacity", "duration-300");
  e.classList.add("hidden");
  let open = false, busy = false, step = 0, line = "";
  function to(n: number, value: string) {
    step = n;
    input.value = value;
    input.maxLength = n ? MAX_NAME : MAX_LINE;
    input.placeholder = n ? "Your name" : "Leave a line";
    input.setAttribute("aria-label", n ? "Your name" : "Leave a line on the globe");
    input.enterKeyHint = n ? "done" : "next";
  }
  input.addEventListener("keydown", (ev) => {
    ev.stopPropagation();
    if (ev.key === "Escape") return on.cancel();
    if (busy || ev.isComposing) return;
    if (ev.key === "Backspace" && step && !input.value) {
      ev.preventDefault();
      to(0, line);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const v = input.value.trim();
      says.textContent = "";
      if (!step) {
        if (!v) return;
        line = v;
        to(1, "");
      } else if (!v) {
        says.textContent = NAME_PLEASE;
      } else {
        busy = input.readOnly = true;
        on.sign(line, v, trap.value);
      }
    }
  });
  for (const type of ["keyup", "keypress"]) input.addEventListener(type, (ev) => ev.stopPropagation());
  input.addEventListener("blur", () => {
    if (open && !busy && !step && !input.value.trim()) on.cancel();
  });
  return {
    get open() { return open; },
    get empty() { return !step && !input.value.trim(); },
    /** At a new mark, or moved with what was typed when the mark is moved. */
    show() {
      if (!open) {
        open = true;
        busy = input.readOnly = false;
        line = says.textContent = "";
        to(0, "");
        e.classList.remove("hidden");
      }
      input.focus({ preventScroll: true });
    },
    /** Turned away: back to the line, with the reason under it. */
    fail(why: string) {
      busy = input.readOnly = false;
      to(0, line);
      says.textContent = why;
      input.focus({ preventScroll: true });
    },
    place(px: number, py: number, on: boolean, boxW: number, boxH: number) {
      e.style.opacity = on ? "1" : "0";
      input.style.pointerEvents = on ? "" : "none";
      if (on) tag.place(px, py, FIELD_W, box.offsetHeight, boxW, boxH);
    },
    hide() {
      if (!open) return;
      open = false;
      e.classList.add("hidden");
      input.blur();
    },
  };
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

  const stage = createStage(canvas, { lat: 40, lon: -20, blend: startBend(), time: opts.time ?? null });
  const cam = stage.camera, layer = host.closest<HTMLElement>("[data-layer]");
  const t0 = performance.now();
  const S = { clock: 37, stage: false, zoomGoal: 1, timer: 0, lastFrame: 0, first: false, disposed: false,
    relabel: false };
  const surface = createSurface(stage);
  let net: Net | null = null, towers: Towers | null = null;
  stage.add(surface);
  stage.add({ draw: () => towers?.draw() });
  stage.add({ draw: () => net?.draw() });
  const marks = createMarks(stage);
  stage.add(marks);
  const running = () => live && !stage.reduced;
  const cityL = Array.from({ length: 6 }, () => makeLabel(over, "city"));
  const cpL = makeLabel(over, "violet"), youL = makeLabel(over, "violet"), capL = makeLabel(over, "caption");
  cpL.text("College Park");
  const all: Label[] = [...cityL, cpL, youL, capL];
  // Pointing at a note holds it (the reader waits) and shows its stamp in the margin; leaving lets it go.
  // The note being read, by turn or pointed at, shows its stamp in the margin (placeNote). Pointing holds it.
  // Whatever ends it (the pointer leaving, the box moving out from under a still pointer as the globe turns, the note
  // turning away, the stage closing), `letGo` hands the reading back, so the marks go on reading themselves out.
  const margin = makeMargin(canvas);
  const pointed = { id: null as string | null, x: -1, y: -1 };
  const note = makeNote(over, {
    enter(ev) {
      onMouse(ev);
      const e = book.entries.find((x) => x.id === noted);
      if (!e) return;
      pointed.id = e.id;
      lookAt(e.id);
    },
    leave: () => letGo(),
  });
  function letGo() {
    if (!pointed.id) return;
    if (getGuestbook().active === pointed.id && pointed.id !== hold.id) lookAt(null);
    pointed.id = null;
  }
  const onMouse = (e: PointerEvent) => {
    pointed.x = e.clientX;
    pointed.y = e.clientY;
  };
  window.addEventListener("pointermove", onMouse, { passive: true });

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
    marks.st.tile = !open;
    if (open) loadGuestbook();
    else {
      compose(null);
      lookAt(null);
    }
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
    else if (e.key === "ArrowRight" || e.key === "ArrowDown") cycle(1, e);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") cycle(-1, e);
  }
  function onDblClick(e: MouseEvent) {
    if (!S.stage) return;
    if (field.empty) compose(null); // the first click of the two set a mark: not meant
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
  /** The signature whose mark is under a point (within 14 px), or -1. */
  function markAt(x: number, y: number) {
    let best = -1, bd = 14 * 14;
    centreDir();
    for (let i = 0; i < book.entries.length; i++) {
      const e = book.entries[i];
      if (facingOf(e.lat, e.lon) < 0.15 || !cam.project(e.lat, e.lon, 0, pt).visible) continue;
      turnOffset(e.turn, off);
      const d = (pt.x + off.x - x) ** 2 + (pt.y + off.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }
  function hoverAt(x: number, y: number, tap = false) {
    const nodes = net ? net.data.nodes : [], n = nodes.length;
    let best = -1, bd = 14 * 14;
    centreDir();
    for (let i = 0; net && i <= n; i++) {
      if (i === n && !reader.known) break;
      const lat = i === n ? reader.lat : nodes[i][0], lon = i === n ? reader.lon : nodes[i][1];
      if (facingOf(lat, lon) < 0.15 || !cam.project(lat, lon, 0, pt).visible) continue;
      const d = (pt.x - x) ** 2 + (pt.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    // A signature under the pointer is read out, before any city (a tap on one is the click's to read).
    const mark = tap ? -1 : markAt(x, y);
    if (mark >= 0) {
      net?.setHover(-1);
      return lookAt(book.entries[mark].id);
    }
    if (!tap && book.active && book.active !== hold.id) lookAt(null);
    if (!net || best === net.st.hover) return;
    if (best >= 0) {
      const isYou = best === n, lat = isYou ? reader.lat : nodes[best][0], lon = isYou ? reader.lon : nodes[best][1];
      const name = isYou ? `You · ${reader.city}` : net.data.names[best];
      const ms = (km(lat, lon, CP.lat, CP.lon) / FIBRE_KMS) * 1000;
      capL.text(best === 0 ? "College Park · 0.0 ms · home" : `${name} · ${ms.toFixed(1)} ms to College Park`);
    }
    net.setHover(best);
  }
  const local = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    // The layer may fly scaled: CSS px of the canvas's own box.
    return [((e.clientX - r.left) / r.width) * cam.width, ((e.clientY - r.top) / r.height) * cam.height];
  };
  // A click is down and up in one place, soon: anything else is a drag. `tap` carries it from the pointer to the
  // click event, where focus can be given to the field (a touch's own mouse events would take it back).
  const tap = { ok: false, touch: false, t: 0, press: 0 };
  function onDown(e: PointerEvent) {
    down = { x: e.clientX, y: e.clientY, tile: !S.stage, moved: false };
    tap.t = performance.now();
    tap.ok = false;
    clearTimeout(tap.press);
    if (S.stage && e.pointerType !== "mouse") { // the owner's long press on a mark takes it off
      const [x, y] = local(e), m = markAt(x, y);
      if (m >= 0) tap.press = window.setTimeout(() => takeOff(book.entries[m]), 700);
    }
  }
  function onUp(e: PointerEvent) {
    clearTimeout(tap.press);
    tap.ok = !!down && e.type === "pointerup" && e.button === 0 && performance.now() - tap.t < 500 &&
      Math.hypot(e.clientX - down.x, e.clientY - down.y) < (e.pointerType === "mouse" ? 4 : 8);
    tap.touch = e.pointerType !== "mouse";
    down = null;
    seen.lat = NaN; // pick the labels again where the drag left the globe
    stage.requestFrame();
  }
  /** Where a resting mouse is over the open globe (canvas CSS px): the turn carries cities under it. */
  let pointer: [number, number] | null = null;
  function onMove(e: PointerEvent) {
    if (down && !down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 8) {
      down.moved = true;
      clearTimeout(tap.press);
    }
    if (e.pointerType !== "mouse" || !S.stage) return;
    if (e.buttons) return unhover();
    pointer = local(e) as [number, number];
    hoverAt(pointer[0], pointer[1]);
  }
  const unhover = () => {
    pointer = null;
    net?.setHover(-1);
    if (book.active && book.active !== hold.id) lookAt(null);
  };
  const onLeave = unhover;
  /** The click: on a mark it reads it (Alt + click is the owner's way to take it off); on the globe it sets one. */
  function onClick(e: MouseEvent) {
    if (!S.stage || !tap.ok) return;
    tap.ok = false;
    const [x, y] = local(e), m = markAt(x, y);
    if (m >= 0) {
      compose(null);
      if (e.altKey) return void takeOff(book.entries[m]);
      net?.setHover(-1);
      return lookAt(book.entries[m].id);
    }
    if (tap.touch) {
      // A tap away from a mark being read puts it away; a tap on a city names it, as before.
      const was = book.active;
      lookAt(null);
      hoverAt(x, y, true);
      if (was || (net && net.st.hover >= 0)) return compose(null);
    }
    if (book.status !== "ready" || hasSigned() || stage.blend !== stage.blendTarget) return; // one mark a person
    const r = canvas.getBoundingClientRect();
    const p = cam.pick(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    compose(p);
  }
  async function takeOff(e: Signature | undefined) {
    if (!e || !(await isOwner()) || !window.confirm(`Take “${e.line}” off the globe?`)) return;
    await removeSignature(e.id);
  }

  // ---- the guestbook: its marks, the mark being set, and the one read out (pointed at, or in its turn) ----
  let book = getGuestbook();
  let pending: Signature | null = null, pendings = 0;
  const hold = { id: null as string | null, timer: 0 }; // the one just signed stays read for a while
  const off = { x: 0, y: 0 };
  const setMarks = () => marks.set(pending ? [...book.entries, pending] : book.entries, pending?.id ?? null);
  /** Set the mark being signed at a spot (moving it keeps what was typed), or take it away. */
  function compose(p: { lat: number; lon: number } | null) {
    if (!p && !pending) return;
    pending = p && { id: `pending:${pendings++}`, name: "", line: "", lat: p.lat, lon: p.lon, at: 0, stamp: "", mine: true, turn: 0 };
    setMarks();
    if (pending) {
      net?.setHover(-1);
      lookAt(null);
      field.show();
    } else field.hide();
    stage.requestFrame();
  }
  const field = makeField(host, {
    cancel: () => compose(null),
    async sign(line, name, trap) {
      const p = pending;
      if (!p) return;
      const why = await signGuestbook(line, name, p.lat, p.lon, trap);
      if (pending !== p) return;
      if (why) return field.fail(why);
      compose(null);
      // Read back at its mark for a while, then the globe turns on.
      hold.id = getGuestbook().active;
      clearTimeout(hold.timer);
      hold.timer = window.setTimeout(() => {
        if (getGuestbook().active === hold.id) lookAt(null);
        hold.id = null;
      }, 6000);
    },
  });
  function readBook() {
    const next = getGuestbook(), was = book;
    book = next;
    if (next.entries !== was.entries) setMarks();
    if (next.active) net?.setHover(-1);
    stage.requestFrame();
  }
  const offBook = onGuestbook(readBook);
  if (book.entries.length) setMarks();

  // As the globe turns, the marks read themselves out: one at a time, the one nearest the middle that hasn't been
  // read lately, for a few seconds or until it turns away. A mark pointed at is read instead; none while one is set.
  const READ_MS = 4200, REST_MS = 700, AGAIN_MS = 25000;
  const auto = { id: null as string | null, since: 0, rest: 0 }, readAt = new Map<string, number>();
  let noted = "";
  function inTurn(now: number) {
    if (book.active || pending || !running() || !S.stage) {
      auto.id = null;
      return;
    }
    const cur = auto.id ? book.entries.find((e) => e.id === auto.id) : undefined;
    if (cur && facingOf(cur.lat, cur.lon) > 0.3 && now - auto.since < READ_MS) return;
    if (auto.id) {
      auto.id = null;
      auto.rest = now + REST_MS;
    }
    if (now < auto.rest) return;
    let best: Signature | null = null, bf = 0.7;
    for (const e of book.entries) {
      const f = facingOf(e.lat, e.lon);
      if (f < bf || now - (readAt.get(e.id) ?? -1e9) < AGAIN_MS || !cam.project(e.lat, e.lon, 0, pt).visible) continue;
      if (pt.x < 40 || pt.x > cam.width - 40 || pt.y < 50 || pt.y > cam.height - 30) continue;
      bf = f;
      best = e;
    }
    if (!best) return;
    auto.id = best.id;
    auto.since = now;
    readAt.set(best.id, now);
  }
  function placeNote(now: number) {
    centreDir();
    inTurn(now);
    const id = book.active ?? auto.id, i = id ? book.entries.findIndex((e) => e.id === id) : -1, e = book.entries[i];
    marks.st.hover = i;
    if (pending) {
      cam.project(pending.lat, pending.lon, 0, pt);
      field.place(pt.x, pt.y, pt.visible && facingOf(pending.lat, pending.lon) > 0.15, cam.width, cam.height);
    }
    if (!e || !S.stage || stage.blend !== stage.blendTarget) {
      letGo();
      margin.hide();
      return note.hide();
    }
    if (e.id !== noted) {
      noted = e.id;
      note.set(e.line, e.name, e.stamp);
    }
    cam.project(e.lat, e.lon, 0, pt);
    turnOffset(e.turn, off);
    const shows = pt.visible && facingOf(e.lat, e.lon) > 0.2;
    note.place(pt.x + off.x, pt.y + off.y, shows, cam.width, cam.height);
    if (shows && e.stamp) margin.show(e.stamp, e.at);
    else margin.hide();
    if (pointed.id && (!shows || pointed.id !== e.id || !note.contains(pointed.x, pointed.y))) letGo();
  }

  // The arrow keys go round the marks, eastward with → or ↓ and westward with ← or ↑: the globe turns to bring the
  // next one to the middle and it is read there for a while, as one just signed is. From none, the nearest that way.
  const fly = { on: false, t: 0, ms: 0, lat0: 0, lon0: 0, dlat: 0, dlon: 0 };
  const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180; // degrees, to −180…180
  function cycle(step: 1 | -1, ev: KeyboardEvent) {
    if (pending || !book.entries.length) return;
    ev.preventDefault();
    const ring = [...book.entries].sort((p, q) => p.lon - q.lon || p.lat - q.lat || (p.id < q.id ? -1 : 1));
    const at = ring.findIndex((e) => e.id === (book.active ?? auto.id));
    let next = ring[(at + step + ring.length) % ring.length];
    if (at < 0) { // none being read: the first one east (or west) of the middle
      let bd = Infinity;
      for (const e of ring) {
        const d = (wrap((e.lon - cam.lon / RAD) * step) + 360) % 360;
        if (d < bd) {
          bd = d;
          next = e;
        }
      }
    }
    fly.lat0 = cam.lat;
    fly.lon0 = cam.lon;
    fly.dlat = Math.max(-cam.latLimit, Math.min(cam.latLimit, next.lat * RAD)) - cam.lat;
    fly.dlon = wrap(next.lon - cam.lon / RAD) * RAD;
    fly.ms = 450 + 550 * Math.min(1, Math.hypot(fly.dlat, fly.dlon * Math.cos(cam.lat + fly.dlat / 2)) / Math.PI);
    fly.t = performance.now();
    fly.on = true;
    net?.setHover(-1);
    readAt.set(next.id, fly.t + fly.ms);
    lookAt(next.id);
    hold.id = next.id;
    clearTimeout(hold.timer);
    hold.timer = window.setTimeout(() => {
      if (getGuestbook().active === hold.id) lookAt(null);
      hold.id = null;
    }, fly.ms + 6000);
    stage.requestFrame();
  }
  function flyOn(now: number) {
    if (!fly.on) return;
    if (down || controls.dragging || !S.stage) return void (fly.on = false); // a hand on the globe takes it over
    const t = running() ? Math.min(1, (now - fly.t) / fly.ms) : 1, k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    cam.lat = fly.lat0 + fly.dlat * k;
    cam.lon = fly.lon0 + fly.dlon * k;
    if (t >= 1) fly.on = false;
    else stage.requestFrame(); // every frame while it turns, not the packets' 30 a second
  }

  S.stage = !isOpen(); // so that setMode applies the first mode in full
  setMode();

  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("dblclick", onDblClick);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("click", onClick);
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
    // It also waits while a mark is being set, and under a signature pointed at; one read in its turn rides along.
    if (spin.paused || grabbed || pending || book.active) {
      spin.v = 0;
      spin.held = frame.now;
    } else if (running() && frame.now - spin.held > SPIN_RESUME_MS) {
      spin.v += (SPIN - spin.v) * Math.min(1, dts * 0.6);
      cam.lon -= spin.v * dts;
      if (!S.stage) pointer = null;
      else if (pointer && spin.v) hoverAt(pointer[0], pointer[1], true); // cities only: a mark would stop it
    }
    flyOn(frame.now);
    tieTheme();
    placeLabels();
    placeNote(frame.now);
    S.lastFrame = frame.now;
    if (running() && net && !S.timer) S.timer = window.setTimeout(tick, Math.max(0, S.lastFrame + 26 - performance.now()));
  });
  const sunTimer = live ? window.setInterval(() => stage.requestFrame(), 60000) : 0; // the sun moves by the minute

  const api = {
    stage, reader,
    get stats() { return stage.stats; },
    get net() { return net; },
    get towers() { return towers; },
    get marks() { return marks; },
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
      offBook();
      clearTimeout(hold.timer);
      clearTimeout(tap.press);
      controls.dispose();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("click", onClick);
      removeEventListener("keydown", onKey);
      net?.dispose();
      towers?.dispose();
      stage.dispose();
      canvas.remove();
      over.remove();
      margin.remove();
      window.removeEventListener("pointermove", onMouse);
      const w = window as unknown as { __globe?: unknown };
      if (w.__globe === api) delete w.__globe;
    },
  };
  (window as unknown as { __globe?: unknown }).__globe = api;
  stage.requestFrame();
  return api;
}
