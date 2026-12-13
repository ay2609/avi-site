/**
 * Pictures on the way in: scaled to at most 1600px on the long side and drawn
 * again through a canvas, which drops everything but the pixels (so no EXIF,
 * no location) before they leave the device. Photographs become JPEG at 0.85;
 * a PNG stays PNG only if it truly has see-through pixels and comes out under
 * 1.5 MB, otherwise it's flattened onto white and goes as JPEG. Some browsers'
 * encoders still add a segment of their own (an EXIF block, a comment), and the
 * server takes pixels only, so what the canvas wrote is cut back to the same
 * allow-list (`stripPicture`) before it leaves.
 */

const LONG_SIDE = 1600;
const PNG_LIMIT = 1.5 * 1024 * 1024;

export function isPicture(file: File): boolean {
  return /^image\/(jpeg|png|webp|gif|heic|heif|avif)$/.test(file.type);
}

/** `longSide` is how large the long side may be: the log's pictures, and the diary's full ones, take the default. */
export async function preparePicture(file: Blob, longSide = LONG_SIDE): Promise<Blob> {
  const { source, width, height, close } = await decode(file);
  try {
    const scale = Math.min(1, longSide / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, w, h);

    if (file.type !== "image/jpeg" && hasAlpha(ctx, w, h)) {
      const png = await encode(canvas, "image/png");
      if (png && png.size < PNG_LIMIT) return strip(png);
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
    }
    const jpeg = await encode(canvas, "image/jpeg", 0.85);
    if (!jpeg) throw new Error("couldn't encode");
    return strip(jpeg);
  } finally {
    close();
  }
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function hasAlpha(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function strip(blob: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const clean = stripPicture(bytes, blob.type);
  return clean === bytes ? blob : new Blob([clean as BlobPart], { type: blob.type });
}

const PNG_KEEP = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "bKGD", "pHYs", "hIST", "sPLT",
  "acTL", "fcTL", "fdAT",
]);

/**
 * The picture's bytes cut back to what a decoder needs, to match the server's allow-list (worker/log/metadata.ts).
 * JPEG: APP0 JFIF, APP2 ICC_PROFILE, APP14 Adobe, the table/frame/scan segments and their entropy data are kept
 * bit-exact; every other APPn and COM segment is dropped, and so is anything after EOI. PNG: the rendering
 * chunks are kept; text, eXIf, tIME and unknown chunks are dropped, and so is anything after IEND. Returns the
 * same array when there is nothing to drop, and also when the bytes don't parse (the server will refuse those).
 */
export function stripPicture(b: Uint8Array, type: string): Uint8Array {
  const out = type === "image/jpeg" ? stripJpeg(b) : type === "image/png" ? stripPng(b) : null;
  if (!out || (out.length === b.length && out.every((v, i) => v === b[i]))) return b;
  return out;
}

const text = (b: Uint8Array, at: number, s: string) => {
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
};

function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let at = 2;
  for (;;) {
    if (b[at] !== 0xff) return null;
    const start = at;
    while (at < b.length && b[at] === 0xff) at++;
    if (at >= b.length) return null;
    const marker = b[at++];
    if (marker === 0xd9) {
      parts.push(new Uint8Array([0xff, 0xd9]));
      break;
    }
    if (marker === 0x00 || marker === 0xd8) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(start, at));
      continue;
    }
    if (at + 2 > b.length) return null;
    const length = (b[at] << 8) | b[at + 1];
    if (length < 2 || at + length > b.length) return null;
    const data = at + 2;
    const isScan = marker === 0xda;
    const keep =
      isScan ||
      (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8) ||
      marker === 0xdb ||
      marker === 0xdc ||
      marker === 0xdd ||
      (marker === 0xe0 && text(b, data, "JFIF\0")) ||
      (marker === 0xe2 && text(b, data, "ICC_PROFILE\0")) ||
      (marker === 0xee && text(b, data, "Adobe"));
    at += length;
    if (isScan) {
      // Entropy-coded data runs to the next marker that isn't a stuffed zero or a restart.
      for (;;) {
        while (at < b.length && b[at] !== 0xff) at++;
        let n = at;
        while (n < b.length && b[n] === 0xff) n++;
        if (n >= b.length) return null;
        if (b[n] === 0 || (b[n] >= 0xd0 && b[n] <= 0xd7)) at = n + 1;
        else {
          at = n - 1;
          break;
        }
      }
    }
    if (keep) parts.push(b.subarray(start, at));
  }
  return concat(parts);
}

function stripPng(b: Uint8Array): Uint8Array | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((v, i) => b[i] === v)) return null;
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let at = 8;
  for (;;) {
    if (at + 12 > b.length) return null;
    const length = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
    if (length > b.length - at - 12) return null;
    const name = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
    const next = at + 12 + length;
    if (PNG_KEEP.has(name)) parts.push(b.subarray(at, next));
    if (name === "IEND") break;
    at = next;
  }
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
