import type { Capture } from "@gonnakeepthis/core";
import { downloadName, fileName } from "./portable";

/**
 * A clean exit for a picture that leaves: what a sent or dragged copy is
 * called. Your own folder and Download keep the descriptive name; a copy that
 * goes to other people says nothing about where it was kept.
 */
export function sendName(capture: Capture): string {
  if (capture.made) return downloadName(capture);
  const ext = fileName(capture).split(".").at(-1) ?? "bin";
  const kind = ext === "gif" ? "gif" : capture.media.mimeType.startsWith("video/") ? "video" : "image";
  return `${kind}-${capture.contentHash.slice(0, 8)}.${ext}`;
}

/**
 * The same picture without what is written around it: camera and phone data,
 * place, dates, comments, editor notes. Only the wrapping is touched, never
 * the picture data, so nothing is re-encoded and nothing gets worse. A file
 * it cannot read comes back as it was.
 */
export function stripMetadata(bytes: Uint8Array, mimeType: string): Uint8Array {
  try {
    switch (mimeType) {
      case "image/jpeg":
        return stripJpeg(bytes) ?? bytes;
      case "image/png":
        return stripPng(bytes) ?? bytes;
      case "image/gif":
        return stripGif(bytes) ?? bytes;
      case "image/webp":
        return stripWebp(bytes) ?? bytes;
      case "video/mp4":
        return stripMp4(bytes) ?? bytes;
      default:
        return bytes;
    }
  } catch {
    return bytes;
  }
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// --- JPEG ---------------------------------------------------------------

/** The Exif orientation, so a phone photo that relies on it still stands up. */
function exifOrientation(seg: Uint8Array): number | undefined {
  // seg: the APP1 body after its length.
  if (ascii(seg, 0, 6) !== "Exif\0\0") return undefined;
  const t = seg.subarray(6);
  const view = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const le = ascii(t, 0, 2) === "II";
  const ifd = view.getUint32(4, le);
  const count = view.getUint16(ifd, le);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (view.getUint16(e, le) === 0x0112) return view.getUint16(e + 8, le);
  }
  return undefined;
}

/** An APP1 that holds only the orientation. */
function orientationOnly(o: number): Uint8Array {
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];
  const len = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff, ...body]);
}

function stripJpeg(b: Uint8Array): Uint8Array | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation: number | undefined;
  let placed = false;
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) return undefined;
    let m = b[at + 1]!;
    // Fill bytes before a marker.
    while (m === 0xff) m = b[++at + 1]!;
    if (m === 0xd9) {
      // Anything after the end (a phone's second picture, depth map, its own Exif) stays behind.
      parts.push(b.subarray(at, at + 2));
      return join(parts);
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      parts.push(b.subarray(at, at + 2));
      at += 2;
      continue;
    }
    const len = (b[at + 2]! << 8) | b[at + 3]!;
    if (len < 2 || at + 2 + len > b.length) return undefined;
    const seg = b.subarray(at, at + 2 + len);
    const body = seg.subarray(4);
    if (m === 0xda) {
      // Start of scan: the picture data runs to the next real marker and is copied as is.
      if (orientation && orientation !== 1 && !placed) {
        parts.splice(parts.length > 1 && isApp0(parts[1]!) ? 2 : 1, 0, orientationOnly(orientation));
        placed = true;
      }
      let p = at + 2 + len;
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && b[p + 1] !== 0xff && !(b[p + 1]! >= 0xd0 && b[p + 1]! <= 0xd7))) p++;
      if (p + 1 >= b.length) return undefined;
      parts.push(b.subarray(at, p));
      at = p;
      continue;
    }
    const drop =
      m === 0xfe || // comment
      (m >= 0xe3 && m <= 0xed) || // APP3..APP13: maker notes, Photoshop/IPTC
      m === 0xef ||
      m === 0xe1 || // Exif, XMP
      (m === 0xe2 && ascii(body, 0, 12) !== "ICC_PROFILE\0");
    if (m === 0xe1 && orientation === undefined) {
      try {
        orientation = exifOrientation(body);
      } catch {
        // An unreadable Exif carries no orientation worth keeping.
      }
    }
    if (!drop) parts.push(seg);
    at += 2 + len;
  }
  return undefined;
}

const isApp0 = (p: Uint8Array) => p[0] === 0xff && p[1] === 0xe0;

// --- PNG ----------------------------------------------------------------

const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function stripPng(b: Uint8Array): Uint8Array | undefined {
  if (ascii(b, 1, 3) !== "PNG") return undefined;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  for (let at = 8; at < b.length; ) {
    if (at + 12 > b.length) return undefined;
    const len = view.getUint32(at);
    const end = at + 12 + len;
    if (end > b.length) return undefined;
    const type = ascii(b, at + 4, 4);
    if (!PNG_DROP.has(type)) parts.push(b.subarray(at, end));
    at = end;
    if (type === "IEND") break;
  }
  return join(parts);
}

// --- GIF ----------------------------------------------------------------

/** Application blocks a GIF needs to play: the loop count. */
const GIF_KEEP_APP = new Set(["NETSCAPE2.0", "ANIMEXTS1.0"]);

function stripGif(b: Uint8Array): Uint8Array | undefined {
  if (ascii(b, 0, 3) !== "GIF") return undefined;
  let at = 13;
  if (b[10]! & 0x80) at += 3 * (1 << ((b[10]! & 7) + 1));
  const parts: Uint8Array[] = [b.subarray(0, at)];
  const subBlocks = (from: number) => {
    let p = from;
    while (p < b.length && b[p] !== 0) p += b[p]! + 1;
    if (p >= b.length) throw new Error("truncated");
    return p + 1;
  };
  while (at < b.length) {
    const kind = b[at]!;
    if (kind === 0x3b) {
      parts.push(b.subarray(at, at + 1));
      return join(parts);
    }
    if (kind === 0x21) {
      const label = b[at + 1]!;
      const end = subBlocks(at + 2);
      const keep = label === 0xff ? b[at + 2] === 11 && GIF_KEEP_APP.has(ascii(b, at + 3, 11)) : label !== 0xfe;
      if (keep) parts.push(b.subarray(at, end));
      at = end;
    } else if (kind === 0x2c) {
      let p = at + 10;
      if (b[at + 9]! & 0x80) p += 3 * (1 << ((b[at + 9]! & 7) + 1));
      const end = subBlocks(p + 1);
      parts.push(b.subarray(at, end));
      at = end;
    } else return undefined;
  }
  // No trailer: keep what was read and close it.
  parts.push(Uint8Array.of(0x3b));
  return join(parts);
}

// --- WebP ---------------------------------------------------------------

function stripWebp(b: Uint8Array): Uint8Array | undefined {
  if (ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return undefined;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [];
  let dropped = false;
  for (let at = 12; at + 8 <= b.length; ) {
    const type = ascii(b, at, 4);
    const size = view.getUint32(at + 4, true);
    const end = Math.min(b.length, at + 8 + size + (size & 1));
    if (type === "EXIF" || type === "XMP ") dropped = true;
    else parts.push(type === "VP8X" ? b.slice(at, end) : b.subarray(at, end));
    at = end;
  }
  if (!dropped) return b;
  const vp8x = parts.find((p) => ascii(p, 0, 4) === "VP8X");
  // Flags: the file no longer says it has Exif (0x08) or XMP (0x04).
  if (vp8x) vp8x[8] = vp8x[8]! & ~0x0c;
  const body = join(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

// --- MP4 ----------------------------------------------------------------

/**
 * Notes, place, device and tool names live in udta/meta boxes; those become
 * empty `free` boxes of the same size, so every offset into the file stays right.
 * The creation and change times become zero.
 */
const XMP_UUID = "be7acfcb97a942e89c71999491e3afac";
const hex = (b: Uint8Array, at: number, n: number) => [...b.subarray(at, at + n)].map((x) => x.toString(16).padStart(2, "0")).join("");

function stripMp4(src: Uint8Array): Uint8Array | undefined {
  if (ascii(src, 4, 4) !== "ftyp") return undefined;
  const b = src.slice();
  const view = new DataView(b.buffer);
  const walk = (from: number, to: number) => {
    for (let at = from; at + 8 <= to; ) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1) {
        size = Number(view.getBigUint64(at + 8));
        header = 16;
      } else if (size === 0) size = to - at;
      if (size < header || at + size > to) return;
      const type = ascii(b, at + 4, 4);
      if (type === "moov" || type === "trak" || type === "mdia") walk(at + header, at + size);
      else if (type === "udta" || type === "meta" || (type === "uuid" && hex(b, at + 8, 16) === XMP_UUID)) {
        b.set([0x66, 0x72, 0x65, 0x65], at + 4);
        b.fill(0, at + header, at + size);
      }
      else if (type === "mvhd" || type === "tkhd" || type === "mdhd") {
        const body = at + header;
        b.fill(0, body + 4, body + 4 + (b[body] === 1 ? 16 : 8));
      }
      at += size;
    }
  };
  walk(0, b.length);
  return b;
}
