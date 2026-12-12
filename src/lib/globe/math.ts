/**
 * The globe's maths: column-major mat4s as WebGL expects (every function writes into `out` and returns it, so
 * the frame loop never allocates), directions on the unit sphere, the sun, and distances on the Earth.
 */

export type Mat4 = Float32Array;
export type Vec3 = Float32Array | Float64Array | number[];

export const RAD = Math.PI / 180;
export const mat4 = (): Mat4 => new Float32Array(16);

/** WebGL clip-space perspective (z in −1…1) from the half extents of the near plane. */
export function frustum(out: Mat4, halfW: number, halfH: number, near: number, far: number): Mat4 {
  out.fill(0);
  out[0] = near / halfW;
  out[5] = near / halfH;
  out[10] = -(far + near) / (far - near);
  out[11] = -1;
  out[14] = (-2 * far * near) / (far - near);
  return out;
}

export function ortho(out: Mat4, halfW: number, halfH: number, near: number, far: number): Mat4 {
  out.fill(0);
  out[0] = 1 / halfW;
  out[5] = 1 / halfH;
  out[10] = -2 / (far - near);
  out[14] = -(far + near) / (far - near);
  out[15] = 1;
  return out;
}

/** View matrix of an eye looking at the origin with +Y as up (the eye must not sit on the Y axis). */
export function lookAtOrigin(out: Mat4, ex: number, ey: number, ez: number): Mat4 {
  const zl = Math.hypot(ex, ey, ez);
  const zx = ex / zl, zy = ey / zl, zz = ez / zl;
  let xx = zz, xz = -zx; // x = up × z, with up = +Y
  const xl = Math.hypot(xx, xz);
  xx /= xl;
  xz /= xl;
  const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx; // y = z × x
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = 0; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

export function multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
  }
  return out;
}

export function invert(out: Mat4, m: Mat4): Mat4 {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const d = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * d;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * d;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * d;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * d;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * d;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * d;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * d;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * d;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * d;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * d;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * d;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * d;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
  return out;
}

/** out[0..3] = m · (x, y, z, w). */
export function transform4(out: Float32Array, m: Mat4, x: number, y: number, z: number, w: number): Float32Array {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12] * w;
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13] * w;
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14] * w;
  out[3] = m[3] * x + m[7] * y + m[11] * z + m[15] * w;
  return out;
}

/** Element-wise a + (b − a)·t. */
export function lerp16(out: Mat4, a: Mat4, b: Mat4, t: number): Mat4 {
  for (let i = 0; i < 16; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

/** dir(lat, lon) = (cos lat · cos lon, sin lat, −cos lat · sin lon), radians in, written at out[o…o+2]. */
export function dirRad<T extends Vec3>(lat: number, lon: number, out: T, o = 0): T {
  const c = Math.cos(lat);
  out[o] = c * Math.cos(lon);
  out[o + 1] = Math.sin(lat);
  out[o + 2] = -c * Math.sin(lon);
  return out;
}

/** Great-circle distance in km between two points in degrees (haversine, mean radius). */
export const R_KM = 6371.0088;
export function km(la1: number, lo1: number, la2: number, lo2: number): number {
  const h = Math.sin(((la2 - la1) * RAD) / 2) ** 2 +
    Math.cos(la1 * RAD) * Math.cos(la2 * RAD) * Math.sin(((lo2 - lo1) * RAD) / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The sun: low-precision formulas (Astronomical Almanac, ~0.01°), plenty for a terminator on a small globe.
const julianDate = (ms: number) => ms / 86400000 + 2440587.5;
function gmst(ms: number): number {
  const deg = 280.46061837 + 360.98564736629 * (julianDate(ms) - 2451545.0);
  return (((deg % 360) + 360) % 360) * RAD;
}

/** Unit vector to the sun in the world frame at time ms; allocation-free. */
export function sunDir(ms: number, out: Float32Array): Float32Array {
  const n = julianDate(ms) - 2451545.0;
  const L = (280.46 + 0.9856474 * n) * RAD, g = (357.528 + 0.9856003 * n) * RAD;
  const lambda = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const lat = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const lon = ra - gmst(ms);
  return dirRad(lat, Math.atan2(Math.sin(lon), Math.cos(lon)), out);
}
