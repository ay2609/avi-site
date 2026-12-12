/**
 * The network between 180 cities (public/globe/net-cities.json), two instanced draws uploaded once. Links are great
 * circles lifted off the surface (higher the longer they are, so the long-haul ones arch over the limb), a hairline
 * at ~30 % ink; packets run along them in the fragment shader from a hash per link, with no CPU per frame. Cities
 * are a dot in a ring with a knockout halo. The shortest path by km from the reader's nearest city to College Park
 * (node 0) is violet, with violet packets that run it end to end in order. Ported from the lab's hybrid/net.js.
 */
import { createProgram, drawInstanced, u1f, u4f } from "./gl";
import { RAD, R_KM, dirRad, km } from "./math";
import { LINK_FS, LINK_VS, NODE_FS, NODE_VS, SEG } from "./shaders";
import type { Stage } from "./stage";

export const FIBRE_KMS = 299792.458 * 0.67; // light in glass, km/s
const SPEED = 0.2; // packet speed, rad/s of arc

/** [lat, lon, rank, flags]: flags & 2 is violet (College Park). */
export type NetData = { nodes: [number, number, number, number][]; names: string[]; links: number[] };

const INK = [1, 1, 1, 0.08, 0.08, 0.1], VIO = [0.89, 0.42, 1, 0.55, 0.16, 0.66];
const BG = [0.026, 0.029, 0.036, 0.931, 0.923, 0.904];
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

type Overlay = { program: WebGLProgram; vao: WebGLVertexArrayObject; buffer: WebGLBuffer;
  loc: Record<string, WebGLUniformLocation | null> };

export function createNet(stage: Stage, net: NetData) {
  const gl = stage.gl, N = net.nodes.length, L = net.links.length / 3;
  const st = { hover: -1, clock: 0, tile: false, packets: true };
  const scaleOf = () => Math.max(0.6, Math.min(1, Math.min(stage.camera.width, stage.camera.height) / 760));

  // ---- links: dir a, lift, dir b, hash, kind, path start, 0, direction, a, b, period, 0 ----
  const lk = new Float32Array(L * 16), dA = [0, 0, 0], dB = [0, 0, 0];
  for (let i = 0; i < L; i++) {
    const a = net.links[i * 3], b = net.links[i * 3 + 1], kind = net.links[i * 3 + 2];
    dirRad(net.nodes[a][0] * RAD, net.nodes[a][1] * RAD, dA);
    dirRad(net.nodes[b][0] * RAD, net.nodes[b][1] * RAD, dB);
    const w = Math.acos(Math.max(-1, Math.min(1, dA[0] * dB[0] + dA[1] * dB[1] + dA[2] * dB[2])));
    // long-haul: 0.04 R at 2 000 km, 0.12 R at most; regional on the ground
    const lift = kind ? Math.min(0.12, 0.04 * Math.pow((w * R_KM) / 2000, 0.8)) : Math.min(0.008, 0.02 * w);
    // a rest after each run (regional 8…30 s, long-haul 20…60 s), so only a few run at once
    const period = w / SPEED + (kind ? 20 + 40 * hash(i + 0.5) : 8 + 22 * hash(i + 0.25));
    lk.set([dA[0], dA[1], dA[2], lift, dB[0], dB[1], dB[2], hash(i), kind, -1, 0, hash(i + 0.75) < 0.5 ? 1 : -1,
      a, b, period, 0], i * 16);
  }
  let pathPeriod = 10;

  // ---- nodes (+ one slot for the reader): dir, tier, index, ping period, ping phase, bits ----
  const nd = new Float32Array((N + 1) * 8);
  const major = net.nodes.map((n) => n[2]).sort((a, b) => b - a)[Math.min(N - 1, 44)]; // the ~45 largest
  for (let i = 0; i < N; i++) {
    const [la, lo, rank, flags] = net.nodes[i];
    dirRad(la * RAD, lo * RAD, nd, i * 8);
    nd[i * 8 + 3] = flags & 2 ? 2 : rank >= major ? 1 : 0;
    nd[i * 8 + 4] = i;
    nd[i * 8 + 5] = 9 + 16 * hash(i + 7.1);
    nd[i * 8 + 6] = hash(i + 3.3);
  }
  let nodeCount = N, labKey = "", topKey = "";

  function overlay(vs: string, fs: string, data: Float32Array, stride: number, attribs: [string, number][],
    uniforms: string[]): Overlay {
    const program = createProgram(gl, vs, fs), loc: Overlay["loc"] = {};
    for (const n of uniforms) loc[n] = gl.getUniformLocation(program, n);
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [name, offset] of attribs) {
      const l = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 4, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(l, 1);
    }
    gl.bindVertexArray(null);
    return { program, vao, buffer, loc };
  }
  let links: Overlay, nodes: Overlay;
  function init() {
    links = overlay(LINK_VS, LINK_FS, lk, 16, [["aA", 0], ["aB", 4], ["aC", 8], ["aD", 12]],
      ["uNet", "uColor", "uInk", "uPk"]);
    gl.useProgram(links.program);
    gl.uniform3fv(links.loc.uColor, [...INK, ...VIO]);
    nodes = overlay(NODE_VS, NODE_FS, nd, 8, [["aP", 0], ["aQ", 4]], ["uNode", "uColor", "uPing", "uTile"]);
    gl.useProgram(nodes.program);
    gl.uniform3fv(nodes.loc.uColor, [...INK, ...VIO, ...BG]);
    stage.requestFrame();
  }
  init();
  const offRestore = stage.on("restore", init);
  const upload = (o: Overlay, data: Float32Array) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, o.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    stage.requestFrame();
  };

  /** Puts the reader at (lat, lon)° and runs the violet path from their nearest city to College Park. */
  function setReader(lat: number, lon: number) {
    dirRad(lat * RAD, lon * RAD, nd, N * 8);
    nd[N * 8 + 3] = 2; nd[N * 8 + 7] = 1; nd[N * 8 + 4] = N; nd[N * 8 + 5] = 17; nd[N * 8 + 6] = 0.5;
    nodeCount = N + 1;
    upload(nodes, nd);
    let s = 0, best = Infinity;
    for (let i = 0; i < N; i++) {
      const d = km(lat, lon, net.nodes[i][0], net.nodes[i][1]);
      if (d < best) {
        best = d;
        s = i;
      }
    }
    const adj: [number, number, number][][] = Array.from({ length: N }, () => []);
    for (let i = 0; i < L; i++) {
      const a = net.links[i * 3], b = net.links[i * 3 + 1];
      const d = km(net.nodes[a][0], net.nodes[a][1], net.nodes[b][0], net.nodes[b][1]);
      adj[a].push([b, d, i]);
      adj[b].push([a, d, i]);
    }
    const dist = new Float64Array(N).fill(Infinity), via = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    dist[s] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < N; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === 0) break;
      done[u] = 1;
      for (const [v, d, li] of adj[u]) {
        if (dist[u] + d < dist[v]) {
          dist[v] = dist[u] + d;
          via[v] = li;
        }
      }
    }
    const path: [number, number][] = [];
    for (let v = 0; v !== s && via[v] >= 0;) {
      const li = via[v], a = net.links[li * 3], b = net.links[li * 3 + 1], from = a === v ? b : a;
      path.unshift([li, from]);
      v = from;
    }
    // the violet run: each link starts when the one before it ends; then a rest of 2 s
    let t = 0;
    for (const [li, from] of path) {
      const o = li * 16;
      const w = Math.acos(Math.max(-1, Math.min(1, lk[o] * lk[o + 4] + lk[o + 1] * lk[o + 5] + lk[o + 2] * lk[o + 6])));
      lk[o + 9] = t;
      lk[o + 11] = net.links[li * 3] === from ? 1 : -1;
      t += w / SPEED + 0.15;
    }
    pathPeriod = t + 2;
    upload(links, lk);
  }

  return {
    st, data: net, setReader,
    /** The cities that carry a label keep the full ring; the rest are a fifth smaller. */
    setLabelled(idx: ArrayLike<number>) {
      const key = Array.prototype.join.call(idx);
      if (key === labKey) return;
      labKey = key;
      for (let i = 0; i < N; i++) nd[i * 8 + 7] = nd[i * 8 + 7] >= 2 ? 2 : 0; // keeps the top bit
      for (let k = 0; k < idx.length; k++) if (idx[k] >= 0) nd[idx[k] * 8 + 7] += 1;
      upload(nodes, nd);
    },
    /** The tile marks only these (the biggest dozen facing the camera). */
    setTop(idx: ArrayLike<number>) {
      const key = Array.prototype.join.call(idx);
      if (key === topKey) return;
      topKey = key;
      for (let i = 0; i < N; i++) nd[i * 8 + 7] = nd[i * 8 + 7] % 2;
      for (let k = 0; k < idx.length; k++) if (idx[k] >= 0) nd[idx[k] * 8 + 7] += 2;
      upload(nodes, nd);
    },
    setHover(i: number) {
      if (i === st.hover) return;
      st.hover = i;
      stage.requestFrame();
    },
    draw() {
      const scale = scaleOf(), pk = st.packets ? 1 : 0;
      gl.useProgram(links.program);
      u4f(gl, links.loc.uNet, 0.75 * Math.max(0.65, scale), 2.4 * Math.max(0.7, scale), st.hover, 0);
      u4f(gl, links.loc.uPk, st.clock, SPEED, 0.015, pathPeriod);
      u4f(gl, links.loc.uInk, 0.17, 0.3, 0.75, pk);
      gl.bindVertexArray(links.vao);
      drawInstanced(gl, gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, L);
      gl.useProgram(nodes.program);
      u4f(gl, nodes.loc.uNode, st.hover, 22, 0, scale);
      u1f(gl, nodes.loc.uTile, st.tile ? 1 : 0);
      u4f(gl, nodes.loc.uPing, st.clock, pk, 0.5, 0);
      gl.bindVertexArray(nodes.vao);
      drawInstanced(gl, gl.TRIANGLE_STRIP, 0, 4, nodeCount);
      gl.bindVertexArray(null);
    },
    dispose() {
      offRestore();
      for (const o of [links, nodes]) {
        gl.deleteProgram(o.program);
        gl.deleteVertexArray(o.vao);
        gl.deleteBuffer(o.buffer);
      }
    },
  };
}

export type Net = ReturnType<typeof createNet>;
