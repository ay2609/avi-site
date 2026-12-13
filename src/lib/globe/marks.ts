/**
 * The guestbook's marks: a dot on the globe where each signature was set (lib/globe/guestbook.ts holds them), ONE
 * gl.POINTS draw from a buffer rewritten when the book changes. In the theme's ink; the one being read out is a
 * little larger, and a mark just set grows in and sends a ring out once. Signatures on the same spot stand on a
 * spiral round it, a few px apart on the screen at any zoom. Only on the stage: the tile has none.
 */
import { createProgram, draw, u4f } from "./gl";
import { turnOffset, type Signature } from "./guestbook";
import { MARK_FS, MARK_VS } from "./shaders";
import type { Stage } from "./stage";

const COLOR = [1, 1, 1, 0.08, 0.08, 0.1, 0.89, 0.42, 1, 0.55, 0.16, 0.66, 0.026, 0.029, 0.036, 0.931, 0.923, 0.904];
const ARM = 3.5; // the sprite's reach round the dot, CSS px
const WET_S = 2; // how long a new mark keeps the frames coming

export function createMarks(stage: Stage) {
  const gl = stage.gl;
  const st = { tile: false, hover: -1 };
  const t0 = performance.now(), off = { x: 0, y: 0 };
  let program: WebGLProgram, vao: WebGLVertexArrayObject, buffer: WebGLBuffer;
  let loc: WebGLUniformLocation | null;
  let data = new Float32Array(0), n = 0, wetUntil = 0;
  const born = new Map<string, number>(); // a fresh mark's birth, on this layer's clock
  const clock = () => (performance.now() - t0) / 1000;

  function init() {
    program = createProgram(gl, MARK_VS, MARK_FS);
    loc = gl.getUniformLocation(program, "uM");
    vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const aM = gl.getAttribLocation(program, "aM"), aO = gl.getAttribLocation(program, "aO");
    gl.enableVertexAttribArray(aM);
    gl.vertexAttribPointer(aM, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(aO);
    gl.vertexAttribPointer(aO, 2, gl.FLOAT, false, 24, 16);
    gl.bindVertexArray(null);
    gl.useProgram(program);
    gl.uniform3fv(gl.getUniformLocation(program, "uColor"), COLOR);
    stage.requestFrame();
  }
  init();
  const offRestore = stage.on("restore", init);

  return {
    st,
    get count() { return n; },
    /** The book as it stands; `fresh` is the mark being set here. */
    set(entries: Signature[], fresh: string | null) {
      n = entries.length;
      data = new Float32Array(n * 6);
      if (fresh && !born.has(fresh)) {
        born.set(fresh, stage.reduced ? -100 : clock());
        wetUntil = clock() + WET_S;
      }
      entries.forEach((e, i) => {
        turnOffset(e.turn, off);
        data.set([e.lat, e.lon, e.mine ? 1 : 0, born.get(e.id) ?? -100, off.x, off.y], i * 6);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      stage.requestFrame();
    },
    draw() {
      if (!n || st.tile) return;
      const now = clock();
      if (now < wetUntil) stage.requestFrame();
      gl.useProgram(program);
      u4f(gl, loc, now, st.hover, ARM, 1);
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

export type Marks = ReturnType<typeof createMarks>;
