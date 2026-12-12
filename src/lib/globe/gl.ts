/**
 * WebGL2 helpers. Draws go through `draw` / `drawInstanced` / `fullscreen` so the stage counts them without
 * wrapping the context.
 */

export const counts = { draws: 0 };

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const lines = src.split("\n").map((l, i) => `${String(i + 1).padStart(4)} ${l}`).join("\n");
    throw new Error(`${gl.getShaderInfoLog(s)}\n${lines}`);
  }
  return s;
}

/** Links a program and binds its `Frame` block, if any, to binding point 0. */
export function createProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!, v = compile(gl, gl.VERTEX_SHADER, vs), f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? "");
  gl.deleteShader(v);
  gl.deleteShader(f);
  const block = gl.getUniformBlockIndex(p, "Frame");
  if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, block, 0);
  return p;
}

export function draw(gl: WebGL2RenderingContext, mode: number, first: number, count: number) {
  gl.drawArrays(mode, first, count);
  counts.draws++;
}

export function drawInstanced(gl: WebGL2RenderingContext, mode: number, first: number, count: number, n: number) {
  gl.drawArraysInstanced(mode, first, count, n);
  counts.draws++;
}

const emptyVao = new WeakMap<WebGL2RenderingContext, WebGLVertexArrayObject>();

/** One triangle over the whole target; the vertex shader builds it from gl_VertexID. */
export function fullscreen(gl: WebGL2RenderingContext, program: WebGLProgram) {
  let vao = emptyVao.get(gl);
  if (!vao) emptyVao.set(gl, (vao = gl.createVertexArray()!));
  gl.bindVertexArray(vao);
  gl.useProgram(program);
  draw(gl, gl.TRIANGLES, 0, 3);
}

/** Forgets context-bound state after a context loss. */
export function resetGl(gl: WebGL2RenderingContext) {
  emptyVao.delete(gl);
}

/** A data texture (no premultiplication or colour-space conversion), mipmapped, repeating across ±180°. */
export function createTexture(gl: WebGL2RenderingContext, src: TexImageSource, flipY: boolean): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

// Uniform writes that skip when the program already holds the value (a location belongs to one program, and a
// context restore makes new location objects, so nothing stale is trusted).
const seen = new WeakMap<WebGLUniformLocation, number[]>();
export function u4f(gl: WebGL2RenderingContext, l: WebGLUniformLocation | null, a: number, b: number, c: number,
  d: number) {
  if (!l) return;
  const v = seen.get(l);
  if (v) {
    if (v[0] === a && v[1] === b && v[2] === c && v[3] === d) return;
    v[0] = a; v[1] = b; v[2] = c; v[3] = d;
  } else seen.set(l, [a, b, c, d]);
  gl.uniform4f(l, a, b, c, d);
}
export function u1f(gl: WebGL2RenderingContext, l: WebGLUniformLocation | null, a: number) {
  if (!l) return;
  const v = seen.get(l);
  if (v) {
    if (v[0] === a) return;
    v[0] = a;
  } else seen.set(l, [a]);
  gl.uniform1f(l, a);
}
