/**
 * The camera: a perspective and an orthographic projection matched at the silhouette's depth and blended
 * element-wise (blend 0 round, 1 flat), orbiting the unit sphere at a fixed distance. Public angles (project,
 * pick) are degrees; the orbit state inside is radians. Below zoom 1 the eye dollies back.
 */
import { RAD, dirRad, frustum, invert, lerp16, lookAtOrigin, mat4, multiply, ortho, transform4 } from "./math";

export const DISTANCE = 2.236068; // √20 at radius 2, for R = 1
const FOCUS = Math.sqrt(DISTANCE * DISTANCE - 1); // depth of the silhouette's tangent circle
const TAN_HALF_FOV = Math.tan(30 * RAD);
const NEAR = 0.1, FAR = 200, ORTHO_NEAR = -40;

export type Projected = { x: number; y: number; visible: boolean };
export type Camera = ReturnType<typeof createCamera>;

export function createCamera() {
  const persp = mat4(), orth = mat4(), view = mat4(), proj = mat4(), viewProj = mat4(), invViewProj = mat4();
  const v4 = new Float32Array(4), w4 = new Float32Array(4), p3 = new Float32Array(3);
  const o3 = new Float32Array(3), d3 = new Float32Array(3), eye = new Float32Array(3);
  const last = { lat: NaN, lon: NaN, zoom: NaN, aspect: NaN, blend: NaN };

  const screen = (out: Projected, x: number, y: number, vis: boolean) => {
    out.x = (x * 0.5 + 0.5) * cam.width;
    out.y = (0.5 - y * 0.5) * cam.height;
    out.visible = vis && Math.abs(x) <= 1 && Math.abs(y) <= 1;
    return out;
  };

  const cam = {
    lon: 0, lat: 0, blend: 0, zoom: 1, aspect: 1, width: 1, height: 1, latLimit: 89 * RAD,
    viewProj, invViewProj,

    setSize(w: number, h: number) {
      cam.width = Math.max(1, w);
      cam.height = Math.max(1, h);
      cam.aspect = cam.width / cam.height;
    },

    update() {
      cam.lat = Math.max(-cam.latLimit, Math.min(cam.latLimit, cam.lat));
      const u = last; // the matrices are a function of these five: an idle frame costs five compares
      if (cam.lat === u.lat && cam.lon === u.lon && cam.zoom === u.zoom && cam.aspect === u.aspect &&
        cam.blend === u.blend) return;
      u.lat = cam.lat; u.lon = cam.lon; u.zoom = cam.zoom; u.aspect = cam.aspect; u.blend = cam.blend;
      dirRad(cam.lat, cam.lon, eye);
      // Zoom < 1 dollies: tan(asin(1/D)) = ½ zoom keeps the globe's radius at 0.433 · short side · zoom.
      const z = cam.zoom, dolly = z < 1, D = dolly ? Math.sqrt(1 + 4 / (z * z)) : DISTANCE;
      lookAtOrigin(view, eye[0] * D, eye[1] * D, eye[2] * D);
      // Fit the shorter side: on a tall canvas the 60° fov is horizontal.
      const a = cam.aspect, sx = a >= 1 ? a : 1, sy = a >= 1 ? 1 : 1 / a, k = TAN_HALF_FOV / (dolly ? 1 : z);
      const focus = dolly ? Math.sqrt(D * D - 1) : FOCUS;
      frustum(persp, k * sx * NEAR, k * sy * NEAR, NEAR, FAR);
      ortho(orth, k * sx * focus, k * sy * focus, ORTHO_NEAR, FAR);
      lerp16(proj, persp, orth, cam.blend);
      multiply(viewProj, proj, view);
      invert(invViewProj, viewProj);
    },

    /** World-space ray through an ndc point: origin on the near plane, unit direction. */
    ray(x: number, y: number, outO: Float32Array, outD: Float32Array) {
      transform4(v4, invViewProj, x, y, -1, 1);
      transform4(w4, invViewProj, x, y, 1, 1);
      for (let i = 0; i < 3; i++) {
        outO[i] = v4[i] / v4[3];
        outD[i] = w4[i] / w4[3] - outO[i];
      }
      const l = Math.hypot(outD[0], outD[1], outD[2]);
      outD[0] /= l; outD[1] /= l; outD[2] /= l;
    },

    /** { lat, lon } in degrees under an ndc point, or null off the globe. */
    pick(x: number, y: number): { lat: number; lon: number } | null {
      cam.ray(x, y, o3, d3);
      const b = o3[0] * d3[0] + o3[1] * d3[1] + o3[2] * d3[2];
      const disc = b * b - (o3[0] * o3[0] + o3[1] * o3[1] + o3[2] * o3[2] - 1);
      if (disc < 0) return null;
      const t = -b - Math.sqrt(disc);
      for (let i = 0; i < 3; i++) p3[i] = o3[i] + d3[i] * t;
      return { lat: Math.asin(Math.max(-1, Math.min(1, p3[1]))) / RAD, lon: Math.atan2(-p3[2], p3[0]) / RAD };
    },

    /**
     * Degrees in, CSS pixels of the canvas box out. `visible` is the shaders' test: a surface point must face
     * the eye along its pixel ray, a raised one must not sit behind the sphere.
     */
    project(lat: number, lon: number, alt: number, out: Projected): Projected {
      dirRad(lat * RAD, lon * RAD, p3);
      const r = 1 + alt;
      transform4(v4, viewProj, p3[0] * r, p3[1] * r, p3[2] * r, 1);
      const x = v4[0] / v4[3], y = v4[1] / v4[3];
      cam.ray(x, y, o3, d3);
      if (v4[3] <= 0) return screen(out, x, y, false); // behind the eye
      if (alt <= 0) out.visible = p3[0] * d3[0] + p3[1] * d3[1] + p3[2] * d3[2] < 0;
      else {
        const b = o3[0] * d3[0] + o3[1] * d3[1] + o3[2] * d3[2];
        const disc = b * b - (o3[0] * o3[0] + o3[1] * o3[1] + o3[2] * o3[2] - 1);
        const t = (p3[0] * r - o3[0]) * d3[0] + (p3[1] * r - o3[1]) * d3[1] + (p3[2] * r - o3[2]) * d3[2];
        out.visible = disc < 0 || t < -b - Math.sqrt(disc);
      }
      return screen(out, x, y, out.visible);
    },
  };
  return cam;
}
