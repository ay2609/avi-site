/**
 * The globe itself: one full-canvas triangle shading the engraving (shaders.ts GLOBE_FS) from the relief field, a
 * WebP whose R is companded height and G the coast distance. A field is fetched and decoded off the main thread,
 * and kept as a source so a context restore can upload it again; until one has arrived the globe is its ground and
 * limb. A sharper field may replace the first later (the tile's 1024 by the stage's 2048).
 */
import { createProgram, createTexture, fullscreen, u1f, u4f } from "./gl";
import { GLOBE_FS, GLOBE_VS } from "./shaders";
import type { Stage } from "./stage";

type Source = ImageBitmap | HTMLImageElement;

async function decode(url: string): Promise<{ src: Source; flipY: boolean }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  try {
    // ImageBitmaps ignore UNPACK_FLIP_Y, so the flip happens in the decode.
    const src = await createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none",
      colorSpaceConversion: "none" });
    return { src, flipY: false };
  } catch {
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    URL.revokeObjectURL(img.src);
    return { src: img, flipY: true };
  }
}

export function createSurface(stage: Stage) {
  const gl = stage.gl;
  let program: WebGLProgram, loc: Record<"field" | "fieldIn" | "hs", WebGLUniformLocation | null>;
  let field: { src: Source; flipY: boolean; width: number } | null = null, tex: WebGLTexture | null = null;
  let blank: WebGLTexture | null = null, fieldIn = -1, disposed = false;

  function init() {
    program = createProgram(gl, GLOBE_VS, GLOBE_FS);
    loc = { field: gl.getUniformLocation(program, "uField"), fieldIn: gl.getUniformLocation(program, "uFieldIn"),
      hs: gl.getUniformLocation(program, "uHs") };
    gl.useProgram(program);
    gl.uniform1i(loc.field, 0);
    fieldIn = -1;
    // Sampled until the field arrives (an unbound unit would give the shader a zero-sized texture).
    blank = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 255, 0, 0]));
    tex = field ? createTexture(gl, field.src, field.flipY) : null;
  }
  init();
  const offRestore = stage.on("restore", init);

  return {
    /** The field's width once it's loaded, else 0. */
    get width() {
      return field?.width ?? 0;
    },
    /** Loads a field; a narrower one than the one held is ignored. Rejects if it can't be fetched. */
    async load(url: string) {
      const next = await decode(url);
      if (disposed || (field && field.width >= next.src.width)) return;
      if (field && "close" in field.src) field.src.close();
      field = { ...next, width: next.src.width };
      if (tex) gl.deleteTexture(tex);
      tex = gl.isContextLost() ? null : createTexture(gl, field.src, field.flipY);
      stage.requestFrame();
    },
    draw() {
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex ?? blank);
      const f = tex ? 1 : 0;
      if (f !== fieldIn) u1f(gl, loc.fieldIn, (fieldIn = f));
      const cam = stage.camera;
      u4f(gl, loc.hs, Math.max(0.5, Math.min(1, Math.min(cam.width, cam.height) / 760)), 1, 1, 0);
      fullscreen(gl, program);
    },
    dispose() {
      disposed = true;
      offRestore();
      gl.deleteProgram(program);
      if (tex) gl.deleteTexture(tex);
      gl.deleteTexture(blank);
      if (field && "close" in field.src) field.src.close();
    },
  };
}
