/**
 * Pictures on the way in: scaled to at most 1600px on the long side and drawn
 * again through a canvas, which drops everything but the pixels (so no EXIF,
 * no location) before they leave the device. Photographs become JPEG at 0.85;
 * a PNG stays PNG only if it truly has see-through pixels and comes out under
 * 1.5 MB, otherwise it's flattened onto white and goes as JPEG.
 */

const LONG_SIDE = 1600;
const PNG_LIMIT = 1.5 * 1024 * 1024;

export function isPicture(file: File): boolean {
  return /^image\/(jpeg|png|webp|gif|heic|heif|avif)$/.test(file.type);
}

export async function preparePicture(file: Blob): Promise<Blob> {
  const { source, width, height, close } = await decode(file);
  try {
    const scale = Math.min(1, LONG_SIDE / Math.max(width, height));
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
      if (png && png.size < PNG_LIMIT) return png;
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
    }
    const jpeg = await encode(canvas, "image/jpeg", 0.85);
    if (!jpeg) throw new Error("couldn't encode");
    return jpeg;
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
