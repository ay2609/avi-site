/**
 * Dragging the globe, with the feel of the site's first globe (three's OrbitControls at rotateSpeed .5, damping
 * .05): a drag turns it π / (short side) radians per CSS px, divided by zoom so a zoomed drag doesn't run away.
 * Each move feeds a pending turn that eases in 5 % a frame (frame-rate independent); what's left at release is the
 * coast, and there is no flick. Two fingers pinch, where pinching is allowed (on the stage). Ported from the lab's
 * kernel2/controls.js and hybrid/main.js.
 */
import type { Stage } from "./stage";

const DAMPING = 0.05;
/** The lab's 1:1 grab turns 1 / (0.433 · short side) rad per px; π / short side is this much more. */
const DRAG_GAIN = 1 / Math.PI / 0.4330127;

export function createControls(stage: Stage, el: HTMLElement, o: { pinch: () => boolean;
  zoomBy: (f: number) => void }) {
  const cam = stage.camera, pointers = new Map<number, [number, number]>();
  let pLon = 0, pLat = 0, pinch = 0, drag: { id: number; lx: number; ly: number } | null = null;

  const clampLat = (v: number) => Math.max(-cam.latLimit, Math.min(cam.latLimit, v));
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  };

  function ease(f: number) {
    cam.lon += pLon * f;
    const lat = cam.lat + pLat * f;
    cam.lat = clampLat(lat);
    if (cam.lat !== lat) pLat = 0;
    pLon *= 1 - f;
    pLat *= 1 - f;
    if (Math.abs(pLon) + Math.abs(pLat) < 2e-5) pLon = pLat = 0;
  }

  function down(e: PointerEvent) {
    if (e.button > 0) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2 && o.pinch()) {
      pinch = spread();
      drag = null;
      return;
    }
    if (pointers.size > 1) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
    drag = { id: e.pointerId, lx: e.clientX, ly: e.clientY };
    stage.requestFrame();
  }

  function move(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pointers.size === 2) {
      const d = spread();
      if (pinch > 0 && d > 0) o.zoomBy(d / pinch);
      pinch = d;
    } else if (drag?.id === e.pointerId) {
      const r = 0.4330127 * Math.min(cam.width, cam.height) * cam.zoom * DRAG_GAIN;
      pLon -= (e.clientX - drag.lx) / r;
      pLat += (e.clientY - drag.ly) / r;
      ease(DAMPING); // OrbitControls updates on every move too, so a faster mouse is damped faster
      drag.lx = e.clientX;
      drag.ly = e.clientY;
      stage.requestFrame();
    }
  }

  function up(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
    if (drag?.id === e.pointerId) drag = null;
    stage.requestFrame();
  }

  const events: [string, (e: PointerEvent) => void][] = [["pointerdown", down], ["pointermove", move],
    ["pointerup", up], ["pointercancel", up]];
  for (const [n, f] of events) el.addEventListener(n, f as EventListener, { passive: true });

  // Each frame (at 60 a second) takes DAMPING of what is still pending: what was dragged is all delivered, a
  // little late, and what's left at release is the coast.
  stage.setTurning((dt) => {
    let easing = false;
    if (pLon || pLat) {
      ease(1 - Math.pow(1 - DAMPING, dt * 60));
      easing = !!(pLon || pLat);
    }
    return !!drag || easing;
  });

  return {
    get dragging() {
      return !!drag || pinch > 0;
    },
    dispose() {
      for (const [n, f] of events) el.removeEventListener(n, f as EventListener);
    },
  };
}
