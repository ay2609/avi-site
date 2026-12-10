/**
 * Pictures. The editor re-encodes before uploading (resized, EXIF gone); this
 * side checks that the bytes really are the type claimed and are pixels only:
 * no EXIF, GPS, XMP, IPTC, comment or trailing data (metadata.ts, an allow-list
 * — a 422 if they have any), keeps them in KV under
 * `media:<id>` with `{type, ext}` metadata, and notes them in the `media`
 * table. They're immutable — an id is never reused — so the GET is cached for
 * a year, but `private`, since the whole editor API sits behind the sign-in.
 * Whether the public may see one is decided elsewhere: only while a visible
 * post uses it.
 */

import { fail, json, newId, readBytes, ID_RE, type Ctx, type D1, type KV } from "./http";
import { scanMetadata } from "./metadata";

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
export async function upload({ db, kv, request }: Ctx): Promise<Response> {
  let type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type === "image/jpg") type = "image/jpeg";
  const kind = TYPES[type];
  if (!kind) throw fail(415, "unsupported-type");
  const bytes = await readBytes(request, MAX_MEDIA_BYTES);
  if (!bytes.length || !kind.magic(bytes)) throw fail(415, "not-that-type");
  const scan = scanMetadata(type, bytes);
  if (scan === "malformed") throw fail(415, "not-that-type");
  if (scan === "metadata") throw fail(422, "has-metadata");
  const id = newId(14);
  const meta: MediaMeta = { type, ext: kind.ext };
  await kv.put(`media:${id}`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    metadata: meta,
  });
  await db
    .prepare("INSERT INTO media (id, ext, type, bytes, created) VALUES (?, ?, ?, ?, ?)")
    .bind(id, kind.ext, type, bytes.length, Date.now())
    .run();
  return json({ id, ext: kind.ext, url: `/api/log/media/${id}.${kind.ext}` }, 201);
}

/** A stored picture's bytes and type, or null when `<id>.<ext>` isn't one. Needs both its row and its bytes. */
export async function loadMedia(db: D1, kv: KV, ref: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const m = /^([A-Za-z0-9_-]+)\.([a-z]+)$/.exec(ref);
  if (!m || !ID_RE.test(m[1]) || !TYPE_OF_EXT[m[2]]) return null;
  const row = await db.prepare("SELECT type FROM media WHERE id = ? AND ext = ?").bind(m[1], m[2]).first<{ type: string }>();
  if (!row) return null;
  const { value, metadata } = await kv.getWithMetadata<MediaMeta>(`media:${m[1]}`, "arrayBuffer");
  if (!value || metadata?.ext !== m[2]) return null;
  return { bytes: value, type: row.type };
}

/** The picture as a response, or a 404. `cache` is its cache-control: private for the editor, none for a backup. */
export async function mediaResponse(db: D1, kv: KV, ref: string, cache: string): Promise<Response> {
  const media = await loadMedia(db, kv, ref);
  if (!media) throw fail(404, "not-found");
  return new Response(media.bytes, {
    headers: {
      "content-type": media.type,
      "content-length": String(media.bytes.byteLength),
      "cache-control": cache,
      "x-content-type-options": "nosniff",
    },
  });
}

/** GET /api/log/media/<id>.<ext> */
export function serve({ db, kv }: Ctx, [ref]: string[]): Promise<Response> {
  return mediaResponse(db, kv, ref, "private, max-age=31536000, immutable");
}
