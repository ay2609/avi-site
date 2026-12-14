/**
 * A guestbook signer's stamp, made the way the end mark is (scripts/end-mark.py, the watch's copper around the ESP32's
 * thermal pad): a square of copper with a four-by-four grid of openings cut in it, the outer ones cut off by the pad's
 * edge, its corners rounded, and one corner clipped for pin 1. The end mark's openings are all thermal crosses; a
 * stamp's are chosen by its seed — a full cross, a cross with a spoke left in, a via, a square pad or plain copper —
 * and so are the spokes' width and which corner is pin 1. The same seed always draws the same stamp, so one visitor
 * keeps one. The seed comes from the Worker (worker/guestbook/), never the fingerprint itself.
 *
 * Same units as the end mark: a 96-unit square, one path, even-odd, in the colour of the words around it.
 */

export const STAMP_VIEW = 96;

const LO = 5.6, HI = 89.6; // the pad's edge, as on the end mark
const ROUND = 6.5; // the pad's corners
const CHAMFER = 7.5; // pin 1

type Pt = [number, number];

/** A small seeded generator (mulberry32 over a cyrb hash of the seed). */
function random(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A cross's outline about (cx, cy): arms `reach` out, `half` wide each side; a missing spoke is cut back to the hub. */
function cross(cx: number, cy: number, reach: number, half: number, missing: number): Pt[] {
  const r = [reach, reach, reach, reach]; // up, right, down, left
  if (missing >= 0) r[missing] = half;
  return [
    [cx - half, cy - r[0]], [cx + half, cy - r[0]], [cx + half, cy - half], [cx + r[1], cy - half],
    [cx + r[1], cy + half], [cx + half, cy + half], [cx + half, cy + r[2]], [cx - half, cy + r[2]],
    [cx - half, cy + half], [cx - r[3], cy + half], [cx - r[3], cy - half], [cx - half, cy - half],
  ];
}

function square(cx: number, cy: number, half: number): Pt[] {
  return [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]];
}

function circle(cx: number, cy: number, r: number): Pt[] {
  return Array.from({ length: 16 }, (_, i) => {
    const t = (i / 16) * Math.PI * 2;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as Pt;
  });
}

/** Cut to the pad: crosses and squares are orthogonally convex, so clamping their corners to its edge cuts them there. */
function fit(pts: Pt[]): Pt[] {
  const c = (v: number) => Math.min(HI, Math.max(LO, v));
  return pts.map(([x, y]) => [c(x), c(y)] as Pt);
}

/**
 * A corner cell, as on the end mark: the cross sits flush in the corner, so its two outer spokes are cut away and the
 * hub's corner is the pad's, rounded, or on pin 1's corner clipped straight across. What's left is an L of the two
 * inner spokes. Drawn for the top left, then mirrored across the pad's middle to its corner.
 */
function corner(which: number, pin: boolean, reach: number, half: number, missing: number): Pt[] {
  const c = LO + half; // the hub's centre, flush with both edges
  const r = c + (missing === 1 ? half : reach), dn = c + (missing === 2 ? half : reach);
  const cut = Math.min(pin ? CHAMFER : ROUND, r - LO - 1, dn - LO - 1);
  const at: Pt[] = pin ? [[LO, LO + cut], [LO + cut, LO]] : Array.from({ length: 5 }, (_, k) => {
    const t = (k / 4) * (Math.PI / 2);
    return [LO + cut * (1 - Math.cos(t)), LO + cut * (1 - Math.sin(t))] as Pt;
  });
  const pts: Pt[] = [...at, [r, LO], [r, c + half], [c + half, c + half], [c + half, dn], [LO, dn]];
  const mid = LO + HI;
  return pts.map(([x, y]) => [which === 1 || which === 2 ? mid - x : x, which >= 2 ? mid - y : y] as Pt);
}

const ring = (pts: Pt[]) => "M" + pts.map(([x, y]) => `${+x.toFixed(1)} ${+y.toFixed(1)}`).join("L") + "Z";

/**
 * The stamp's one path, for `seed` (any string; the Worker's stamp code). `openings` draws it the other way about:
 * only the openings, filled, with no copper round them.
 */
export function stampPath(seed: string, openings = false): string {
  const rnd = random(seed);
  const pin = Math.floor(rnd() * 4);
  const half = 3.2 + rnd() * 1.2; // the spokes' half-width, about the end mark's 3.85
  const reach = 8.4 + rnd() * 1.4;
  // The cells' centres: the outer ones flush with the pad's edge (as the end mark's are), the rest evenly between.
  const first = LO + half, pitch = (HI - LO - 2 * half) / 3;
  let d = openings ? "" : `M0 0L${STAMP_VIEW} 0L${STAMP_VIEW} ${STAMP_VIEW}L0 ${STAMP_VIEW}Z`;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = first + col * pitch, cy = first + row * pitch, pick = rnd();
      const at = row % 3 === 0 && col % 3 === 0 ? (row ? (col ? 2 : 3) : col ? 1 : 0) : -1; // corners clockwise from top left
      if (at >= 0) {
        d += ring(corner(at, at === pin, reach, half, pick < 0.7 ? -1 : 1 + Math.floor(rnd() * 2)));
        continue;
      }
      let pts: Pt[] | null;
      if (pick < 0.5) pts = cross(cx, cy, reach, half, -1);
      else if (pick < 0.72) pts = cross(cx, cy, reach, half, Math.floor(rnd() * 4));
      else if (pick < 0.86) pts = row && col && row < 3 && col < 3 ? circle(cx, cy, half + 1.6) : cross(cx, cy, reach, half, -1);
      else if (pick < 0.95) pts = square(cx, cy, half + 2.2);
      else pts = null; // plain copper
      if (pts) d += ring(fit(pts));
    }
  }
  return d;
}
