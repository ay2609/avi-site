/**
 * Decides whether a picture is pixels only. The owner's rule is that an uploaded picture carries no EXIF, GPS,
 * XMP, IPTC or comment of any kind, so this is an allow-list: each container is walked as its own format lays it
 * out (never by searching the file for a string), and only the segments, chunks or blocks a decoder needs are
 * accepted. Anything else — a known metadata carrier, an unknown one, or bytes after the end marker — is
 * "metadata". Bytes after the end are metadata (422) rather than malformed (415) because the file does decode:
 * it is a real picture with something smuggled behind it (an EXIF block appended after the JPEG's EOI is the
 * classic). "Malformed" is for a container that can't be walked at all, which can't be vouched for either.
 * The editor's own canvas encoder output is run through the same allow-list in images.ts before it is sent.
 */

export type Scan = "clean" | "metadata" | "malformed";

const ascii = (b: Uint8Array, at: number, text: string): boolean => {
  if (at + text.length > b.length) return false;
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false;
  return true;
};
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u32le = (b: Uint8Array, at: number) => ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0;

/** Scans an image of the given MIME type (already checked against its magic bytes). */
export function scanMetadata(type: string, bytes: Uint8Array): Scan {
  if (type === "image/jpeg") return scanJpeg(bytes);
  if (type === "image/png") return scanPng(bytes);
  if (type === "image/webp") return scanWebp(bytes);
  if (type === "image/gif") return scanGif(bytes);
  return "malformed";
}

/** JPEG markers a decoder needs: SOFn, DHT and DAC (C0–CF but for the reserved C8), DQT, DNL and DRI. */
const jpegStructural = (m: number) =>
  (m >= 0xc0 && m <= 0xcf && m !== 0xc8) || m === 0xdb || m === 0xdc || m === 0xdd;

/** The APPn segments a picture may keep: JFIF, an ICC profile, and Adobe's colour-transform marker. */
function jpegAppAllowed(b: Uint8Array, marker: number, data: number): boolean {
  if (marker === 0xe0) return ascii(b, data, "JFIF\0");
  if (marker === 0xe2) return ascii(b, data, "ICC_PROFILE\0");
  if (marker === 0xee) return ascii(b, data, "Adobe");
  return false;
}

/**
 * Marker segments from SOI to EOI. Allowed: APP0 JFIF, APP2 ICC_PROFILE, APP14 Adobe, DQT/DHT/DAC/DRI/DNL/SOFn
 * and SOS with its entropy-coded data (0xFF00 stuffing and RSTn inside it). Any other APPn (Exif, XMP, IPTC in
 * APP13, …), COM, or unknown marker is metadata. After EOI only zero padding may follow.
 */
function scanJpeg(b: Uint8Array): Scan {
  if (b[0] !== 0xff || b[1] !== 0xd8) return "malformed";
  let at = 2;
  for (;;) {
    // A marker is 0xFF, any number of 0xFF fill bytes, then its code.
    if (at >= b.length || b[at] !== 0xff) return "malformed";
    while (at < b.length && b[at] === 0xff) at++;
    if (at >= b.length) return "malformed";
    const marker = b[at++];
    if (marker === 0xd9) {
      for (; at < b.length; at++) if (b[at] !== 0) return "metadata"; // data hidden after the end of the picture
      return "clean";
    }
    if (marker === 0x00 || marker === 0xd8) return "malformed";
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // no length
    if (at + 2 > b.length) return "malformed";
    const length = u16be(b, at);
    if (length < 2 || at + length > b.length) return "malformed";
    const isScan = marker === 0xda;
    if (!isScan && !jpegStructural(marker) && !jpegAppAllowed(b, marker, at + 2)) return "metadata";
    at += length;
    if (!isScan) continue;
    // Entropy-coded data: runs until a marker that is neither a stuffed zero nor a restart.
    for (;;) {
      while (at < b.length && b[at] !== 0xff) at++;
      let n = at;
      while (n < b.length && b[n] === 0xff) n++;
      if (n >= b.length) return "malformed";
      if (b[n] === 0 || (b[n] >= 0xd0 && b[n] <= 0xd7)) {
        at = n + 1;
        continue;
      }
      at = n - 1; // the 0xFF in front of the next real marker
      break;
    }
  }
}

const PNG_ALLOWED = new Set([
  "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "bKGD", "pHYs", "hIST", "sPLT",
  "acTL", "fcTL", "fdAT",
]);

/** Chunks (length, type, data, CRC) from the signature to IEND; only the rendering chunks above are allowed, and nothing after IEND. */
function scanPng(b: Uint8Array): Scan {
  if (!startsWith8(b)) return "malformed";
  let at = 8;
  let first = true;
  for (;;) {
    if (at + 8 > b.length) return "malformed";
    const length = u32be(b, at);
    const name = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
    const data = at + 8;
    if (length > b.length - data - 4) return "malformed";
    if (first && name !== "IHDR") return "malformed";
    first = false;
    // Text (tEXt/zTXt/iTXt), eXIf, tIME and every unknown chunk are metadata.
    if (!PNG_ALLOWED.has(name)) return "metadata";
    at = data + length + 4;
    if (name === "IEND") return at === b.length ? "clean" : "metadata";
  }
}

function startsWith8(b: Uint8Array): boolean {
  return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v);
}

const WEBP_ALLOWED = ["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"];

/** RIFF chunks (fourcc, little-endian size, data padded to even): picture chunks only, no EXIF/XMP flag, nothing past the RIFF size. */
function scanWebp(b: Uint8Array): Scan {
  if (!ascii(b, 0, "RIFF") || !ascii(b, 8, "WEBP")) return "malformed";
  const end = 8 + u32le(b, 4);
  if (end > b.length || end < 12) return "malformed";
  let at = 12;
  while (at < end) {
    if (at + 8 > end) return "malformed";
    const size = u32le(b, at + 4);
    const data = at + 8;
    if (size > end - data) return "malformed";
    if (!WEBP_ALLOWED.some((n) => ascii(b, at, n))) return "metadata"; // EXIF, XMP , unknown
    // VP8X flags: 0x08 EXIF present, 0x04 XMP present.
    if (ascii(b, at, "VP8X")) {
      if (size < 10) return "malformed";
      if ((b[data] & 0x0c) !== 0) return "metadata";
    }
    at = data + size + (size & 1);
  }
  if (at > end) return "malformed";
  return end === b.length ? "clean" : "metadata";
}

/** Skips a run of data sub-blocks (a length byte, that many bytes, ending on a zero length); -1 when it runs off the end. */
function skipSubBlocks(b: Uint8Array, at: number): number {
  for (;;) {
    if (at >= b.length) return -1;
    const n = b[at++];
    if (n === 0) return at;
    at += n;
  }
}

/**
 * Blocks after the screen descriptor, up to the trailer. Allowed: images, graphic control, and the NETSCAPE2.0
 * and ANIMEXTS1.0 application extensions (looping). Comment, plain-text, XMP and any other extension is
 * metadata, and so is anything after the trailer.
 */
function scanGif(b: Uint8Array): Scan {
  if (!ascii(b, 0, "GIF87a") && !ascii(b, 0, "GIF89a")) return "malformed";
  if (b.length < 13) return "malformed";
  let at = 13;
  if (b[10] & 0x80) at += 3 * (1 << ((b[10] & 7) + 1));
  for (;;) {
    if (at >= b.length) return "malformed";
    const block = b[at++];
    if (block === 0x3b) return at === b.length ? "clean" : "metadata";
    if (block === 0x21) {
      if (at >= b.length) return "malformed";
      const label = b[at++];
      if (label === 0xff) {
        if (at >= b.length) return "malformed";
        if (!(b[at] === 11 && (ascii(b, at + 1, "NETSCAPE2.0") || ascii(b, at + 1, "ANIMEXTS1.0")))) return "metadata";
      } else if (label !== 0xf9) {
        return "metadata"; // comment (FE), plain text (01), unknown
      }
      at = skipSubBlocks(b, at);
    } else if (block === 0x2c) {
      if (at + 9 > b.length) return "malformed";
      const packed = b[at + 8];
      at += 9;
      if (packed & 0x80) at += 3 * (1 << ((packed & 7) + 1));
      at += 1; // LZW minimum code size
      at = skipSubBlocks(b, at);
    } else {
      return "malformed";
    }
    if (at < 0) return "malformed";
  }
}
