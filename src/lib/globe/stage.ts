/**
 * The stage: one WebGL2 context, the frame block every program reads, the layers, and a loop that sleeps whenever
 * nothing can be seen or moves (off screen, under another article, a hidden tab, a lost context). Per frame the CPU
 * eases a few scalars, writes one 224-byte block and lets each layer issue its draws; nothing in the loop allocates.
 * Ported from the lab's kernel2/stage.js, cut to what the site draws: the shaders' clock is held still (the network
 * keeps its own), the blend runs 0…1, and there is no fly-to, rings or simulated clock.
 */
import { createCamera } from "./camera";
import { counts, resetGl } from "./gl";
import { RAD, sunDir } from "./math";

const STILL_T = 12; // s: the clock the shaders see (tower pings are drawn as they stand at this moment)
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
const cubicInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export type Frame = { now: number; dt: number; count: number };
export type Layer = { draw(frame: Frame): void; dispose?(): void };
type Events = { frame: Frame; restore: undefined };

export type StageOptions = {
  lat: number;
  lon: number;
  blend: number;
  /** Sim time for the sun, ms since the epoch; null follows the wall clock. */
  time: number | null;
};

export function createStage(canvas: HTMLCanvasElement, o: StageOptions) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: true, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is not available");
  const camera = createCamera();
  camera.lat = o.lat * RAD;
  camera.lon = o.lon * RAD;
  camera.blend = clamp(o.blend, 0, 1);
  camera.latLimit = 89 * RAD;

  const reducedMq = matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedMq.matches;
  const onReduced = (e: MediaQueryListEvent) => {
    reduced = e.matches;
    stage.requestFrame();
  };
  const listeners: { [K in keyof Events]: ((a: Events[K]) => void)[] } = { frame: [], restore: [] };
  const layers: Layer[] = [], block = new Float32Array(56), sun = new Float32Array(3);
  const frame: Frame = { now: 0, dt: 0, count: 0 };
  const stats = { fps: 0, frameMs: 0, drawCalls: 0, frames: 0 };
  let ubo: WebGLBuffer | null = null, raf = 0, last = 0, pending = true, visible = true, covered = false;
  let lost = false, disposed = false, pr = 1;
  let light = 0, lightTarget = 0, blend = camera.blend, blendTarget = blend;
  let zoomTo: { from: number; to: number; t0: number; ms: number } | null = null;
  let turning: ((dt: number) => boolean) | null = null;

  const stage = {
    gl, camera, stats, canvas,
    get reduced() { return reduced; },
    get light() { return light; },
    get blend() { return blend; },
    get blendTarget() { return blendTarget; },
    get pr() { return pr; },
    /** Visible, uncovered, the tab shown and the context alive: frames are drawn. */
    get running() { return canRun(); },
    add(layer: Layer) {
      layers.push(layer);
      stage.requestFrame();
      return layer;
    },
    on<K extends keyof Events>(name: K, fn: (a: Events[K]) => void) {
      listeners[name].push(fn);
      return () => {
        const l = listeners[name], i = l.indexOf(fn);
        if (i >= 0) l.splice(i, 1);
      };
    },
    /** The controls' per-frame step: true while the globe still turns. */
    setTurning(fn: (dt: number) => boolean) {
      turning = fn;
    },
    /** 0 dark … 1 paper: the colours, stepped over the site's 0.3 s cross-fade. */
    setLight(t: number) {
      lightTarget = clamp(t, 0, 1);
      stage.requestFrame();
    },
    /** 0 perspective, 1 orthographic, smoothed (the site's exp(-10 t)); snap jumps there. */
    setBlend(b: number, snap = false) {
      blendTarget = clamp(b, 0, 1);
      // Unseen, it would ease only once it's back in view: it's there already instead.
      if (snap || !canRun()) blend = blendTarget;
      stage.requestFrame();
    },
    setZoom(z: number, ease = 0) {
      z = clamp(z, 0.5, 4);
      zoomTo = ease > 0 && !reduced ? { from: camera.zoom, to: z, t0: performance.now(), ms: ease * 1000 } : null;
      if (!zoomTo) camera.zoom = z;
      stage.requestFrame();
    },
    setCovered(b: boolean) {
      covered = b;
      stage.requestFrame();
    },
    requestFrame() {
      pending = true;
      schedule();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      reducedMq.removeEventListener("change", onReduced);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      for (const l of layers.splice(0)) l.dispose?.();
      gl.deleteBuffer(ubo);
      resetGl(gl);
    },
  };

  function emit<K extends keyof Events>(name: K, arg: Events[K]) {
    const l = listeners[name];
    for (let i = 0; i < l.length; i++) l[i](arg);
  }

  function initGl() {
    ubo = gl!.createBuffer();
    gl!.bindBuffer(gl!.UNIFORM_BUFFER, ubo);
    gl!.bufferData(gl!.UNIFORM_BUFFER, block.byteLength, gl!.DYNAMIC_DRAW);
    gl!.bindBufferBase(gl!.UNIFORM_BUFFER, 0, ubo);
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
  }
  function onLost(e: Event) {
    e.preventDefault();
    lost = true;
    cancelAnimationFrame(raf);
    raf = 0;
  }
  function onRestored() {
    lost = false;
    resetGl(gl!);
    initGl();
    emit("restore", undefined);
    stage.requestFrame();
  }

  const canRun = () => visible && !covered && !lost && !disposed && document.visibilityState !== "hidden";
  function schedule() {
    if (raf || !canRun()) return;
    raf = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    raf = 0;
    if (!canRun()) return void (last = 0);
    const start = performance.now(), dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    if (last) stats.fps += (1 / Math.max(dt, 1e-3) - stats.fps) * 0.1;
    last = now;
    const moving = update(dt, now) || pending;
    pending = false;
    render(dt);
    stats.frameMs += (performance.now() - start - stats.frameMs) * 0.1;
    // Easing runs on the real time between frames (30 fps under the packets' driver, or a slow GPU's rate); a
    // frame after rest starts again from one 60 Hz step, so the first move after a pause doesn't jump.
    if (moving) schedule();
    else last = 0;
  }

  /** Eases the stage's scalars; true while anything still moves. */
  function update(dt: number, now: number) {
    let moving = false;
    if (light !== lightTarget) {
      const step = dt / 0.3;
      light = lightTarget > light ? Math.min(lightTarget, light + step) : Math.max(lightTarget, light - step);
      moving = true;
    }
    if (blend !== blendTarget) {
      blend += (blendTarget - blend) * (1 - Math.exp(-10 * dt));
      if (Math.abs(blend - blendTarget) < 1e-4) blend = blendTarget;
      moving = true;
    }
    if (zoomTo) {
      const t = Math.min(1, (now - zoomTo.t0) / zoomTo.ms);
      camera.zoom = zoomTo.from + (zoomTo.to - zoomTo.from) * cubicInOut(t);
      if (t === 1) zoomTo = null;
      moving = true;
    }
    return (turning ? turning(dt) : false) || moving;
  }

  function render(dt: number) {
    const w = canvas.width, h = canvas.height, b = block;
    camera.blend = blend;
    camera.update();
    frame.now = performance.now();
    frame.dt = dt;
    frame.count++;
    sunDir(o.time ?? Date.now(), sun);
    b.set(camera.viewProj, 0);
    b.set(camera.invViewProj, 16);
    b[32] = w; b[33] = h; b[34] = 1 / w; b[35] = 1 / h;
    b[36] = STILL_T; b[37] = 0; b[38] = dt; b[39] = frame.count;
    b[40] = sun[0]; b[41] = sun[1]; b[42] = sun[2];
    b[43] = 1 / (0.4330127 * Math.min(w, h) * camera.zoom); // world units per device px at the limb
    b[44] = smooth(light); b[45] = blend; b[46] = pr; b[47] = 1;
    // 48…55, the pointer, stay 0: nothing here reads them.
    gl!.bindBuffer(gl!.UNIFORM_BUFFER, ubo);
    gl!.bufferSubData(gl!.UNIFORM_BUFFER, 0, b);
    gl!.viewport(0, 0, w, h);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    counts.draws = 0;
    for (let i = 0; i < layers.length; i++) layers[i].draw(frame);
    stats.drawCalls = counts.draws;
    stats.frames++;
    emit("frame", frame);
  }

  // Backing size follows the box in device pixels, capped at 2× so a 3× phone doesn't pay 2.25× the fill.
  const ro = new ResizeObserver(([e]) => {
    const dpr = devicePixelRatio || 1, box = e.contentBoxSize[0], dev = e.devicePixelContentBoxSize?.[0];
    pr = Math.min(dpr, 2);
    const w = Math.max(1, Math.round(dev ? (dev.inlineSize * pr) / dpr : box.inlineSize * pr));
    const h = Math.max(1, Math.round(dev ? (dev.blockSize * pr) / dpr : box.blockSize * pr));
    // The shaders' pixel ratio is the backing store's own, not devicePixelRatio: where the two disagree (headless
    // Chromium with an emulated scale reports device-pixel sizes at 1x) lines and dots drawn for 2x on a 1x canvas
    // came out twice as heavy and blurred.
    if (box.inlineSize > 0) pr = Math.max(0.5, Math.min(2, w / box.inlineSize));
    camera.setSize(box.inlineSize, box.blockSize);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (!lost && !disposed) render(0); // resizing cleared the canvas: never show a blank frame
    stage.requestFrame();
  });
  try {
    ro.observe(canvas, { box: "device-pixel-content-box" });
  } catch {
    ro.observe(canvas);
  }
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    stage.requestFrame();
  });
  io.observe(canvas);
  document.addEventListener("visibilitychange", schedule);
  reducedMq.addEventListener("change", onReduced);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  initGl();
  return stage;
}

export type Stage = ReturnType<typeof createStage>;
