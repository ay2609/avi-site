/**
 * Pictures. The editor re-encodes before uploading (resized, EXIF gone); this
 * side only checks that the bytes really are the type claimed, keeps them under
 * `media:<id>` with `{type, ext}` metadata, and serves them back. They're
 * immutable — an id is never reused — so the GET is cached for a year, but
 * `private`, since the whole API sits behind the sign-in.
 */

import { fail, json, newId, readBytes, ID_RE, type Ctx, type KV } from "./http";

const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

const TYPES: Record<string, { ext: string; magic: (b: Uint8Array) => boolean }> = {
  "image/jpeg": { ext: "jpg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: "png", magic: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  "image/gif": { ext: "gif", magic: (b) => startsWith(b, [0x47, 0x49, 0x46, 0x38]) },
  "image/webp": {
    ext: "webp",
    magic: (b) => startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b.subarray(8), [0x57, 0x45, 0x42, 0x50]),
  },
};
const TYPE_OF_EXT: Record<string, string> = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((v, i) => bytes[i] === v);
}

interface MediaMeta {
  type: string;
  ext: string;
}

/** POST /api/log/media — raw bytes with their Content-Type. */
export async function upload({ kv, request }: Ctx): Promise<Response> {
  let type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpg") type = "image/jpeg";
  const kind = TYPES[type];
  if (!kind) throw fail(415, "unsupported-type");
  const bytes = await readBytes(request, MAX_MEDIA_BYTES);
  if (!bytes.length || !kind.magic(bytes)) throw fail(415, "not-that-type");
  const id = newId(14);
  const meta: MediaMeta = { type, ext: kind.ext };
  await kv.put(`media:${id}`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    metadata: meta,
  });
  return json({ id, ext: kind.ext, url: `/api/log/media/${id}.${kind.ext}` }, 201);
}

/** A stored picture's bytes and type, or null when `<id>.<ext>` isn't one. Shared with publishing. */
export async function loadMedia(kv: KV, ref: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const m = /^([A-Za-z0-9_-]+)\.([a-z]+)$/.exec(ref);
  if (!m || !ID_RE.test(m[1]) || !TYPE_OF_EXT[m[2]]) return null;
  const { value, metadata } = await kv.getWithMetadata<MediaMeta>(`media:${m[1]}`, "arrayBuffer");
  if (!value || metadata?.ext !== m[2]) return null;
  return { bytes: value, type: metadata.type };
}

/** GET /api/log/media/<id>.<ext> */
export async function serve({ kv }: Ctx, ref: string): Promise<Response> {
  const media = await loadMedia(kv, ref);
  if (!media) throw fail(404, "not-found");
  return new Response(media.bytes, {
    headers: {
      "content-type": media.type,
      "content-length": String(media.bytes.byteLength),
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
