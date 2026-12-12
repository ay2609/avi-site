/**
 * The cell towers: 60 000 real OpenCelliD points (public/globe/towers-points.bin, "TWR1", a u32 count, then 6 bytes
 * a point: lon, lat as u16, density, radio as u8), ONE gl.POINTS draw from a buffer uploaded once. A dot in the
 * theme's ink, alpha and size by density, hidden on the far side and faded toward the limb; they fade in over
 * 400 ms on arrival. Fainter on the small globe of the tile. Ported from the lab's hybrid/towers.js.
 */
import { createProgram, draw, u4f } from "./gl";
import { TOWER_FS, TOWER_VS } from "./shaders";
import type { Stage } from "./stage";

const INK = [1, 1, 1, 0.08, 0.08, 0.1];
const FADE_MS = 400;
const TUNE = { size: 1, floor: 0.08, ceil: 0.34, cap: 2.1, grow: 0.4 };
export function createTowers(stage: Stage, bin: ArrayBuffer) {
  const gl = stage.gl, n = bin.byteLength >= 8 ? new DataView(bin).getUint32(4, true) : 0;
  if (String.fromCharCode(...new Uint8Array(bin, 0, Math.min(4, bin.byteLength))) !== "TWR1" ||
    bin.byteLength < 8 + n * 6) throw new Error("towers-points.bin: bad header");
  const data = new Uint8Array(bin, 8, n * 6);
  const st = { tile: false, pings: true };
  const t0 = performance.now();
  let program: WebGLProgram, vao: WebGLVertexArrayObject, buffer: WebGLBuffer;
  let loc: Record<"uA" | "uB", WebGLUniformLocation | null>;

  function init() {
    program = createProgram(gl, TOWER_VS, TOWER_FS);
    loc = { uA: gl.getUniformLocation(program, "uA"), uB: gl.getUniformLocation(program, "uB") };
    vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const aLL = gl.getAttribLocation(program, "aLL"), aDR = gl.getAttribLocation(program, "aDR");
    gl.enableVertexAttribArray(aLL);
    gl.vertexAttribPointer(aLL, 2, gl.UNSIGNED_SHORT, true, 6, 0);
    gl.enableVertexAttribArray(aDR);
    gl.vertexAttribPointer(aDR, 2, gl.UNSIGNED_BYTE, true, 6, 4);
    gl.bindVertexArray(null);
    gl.useProgram(program);
    gl.uniform3fv(gl.getUniformLocation(program, "uColor"), INK);
    stage.requestFrame();
  }
  init();
  const offRestore = stage.on("restore", init);

  return {
    st, count: n,
    draw() {
      const cam = stage.camera, z = cam.zoom, reduced = stage.reduced;
      const k = reduced ? 1 : Math.min(1, (performance.now() - t0) / FADE_MS);
      if (k < 1) stage.requestFrame();
      // Sizes are CSS px; the shader turns them into device px by the stage's pixel ratio (uTheme.z).
      const s = Math.max(0.6, Math.min(1, Math.min(cam.width, cam.height) / 760));
      const zoomGrow = 1 + TUNE.grow * Math.log2(Math.max(1, z));
      const ping = st.pings && !reduced ? 1 : 0, fk = k * k * (3 - 2 * k);
      const g = (Math.min(cam.width, cam.height) * z) / 800; // a small globe packs more towers per pixel: thinner
      const lowA = (st.tile ? 0.45 : 1) * Math.max(0.3, Math.min(1, 0.2 + 0.6 * g));
      const zk = Math.min(1, Math.max(0, (z - 1) / 1.5));
      gl.useProgram(program);
      u4f(gl, loc.uA, TUNE.size * Math.max(0.7, s), zoomGrow, zk * zk * (3 - 2 * zk), ping);
      u4f(gl, loc.uB, TUNE.floor * lowA, TUNE.ceil * lowA, fk, TUNE.cap);
      gl.bindVertexArray(vao);
      draw(gl, gl.POINTS, 0, n);
      gl.bindVertexArray(null);
    },
    dispose() {
      offRestore();
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(buffer);
    },
  };
}

export type Towers = ReturnType<typeof createTowers>;
