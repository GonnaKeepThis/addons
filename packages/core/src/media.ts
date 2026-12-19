/**
 * Media sniffing from file bytes. Sites often serve files with a wrong or
 * generic Content-Type, so the bytes are the source of truth.
 */

const startsWith = (b: Uint8Array, sig: readonly number[], offset = 0): boolean =>
  sig.every((v, i) => b[offset + i] === v);

const ascii = (b: Uint8Array, offset: number, text: string): boolean =>
  startsWith(b, Array.from(text, (c) => c.charCodeAt(0)), offset);

/** MIME type from magic bytes, or undefined when the format is not recognised. */
export function sniffMimeType(bytes: Uint8Array): string | undefined {
  if (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")) return "image/gif";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) return "image/webp";
  if (ascii(bytes, 4, "ftyp")) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    if (brand.startsWith("avif") || brand.startsWith("avis")) return "image/avif";
    // HEIF: iPhone photos. Browsers cannot show them, but they are not videos
    // either. "mif1" is also an AVIF major brand; the compatible brands decide.
    if (/^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)/.test(brand)) {
      const boxEnd = Math.min(bytes.length, (bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!);
      const compatible = String.fromCharCode(...bytes.subarray(16, Math.max(16, boxEnd)));
      return /avi[fs]/.test(compatible) ? "image/avif" : "image/heic";
    }
    return "video/mp4";
  }
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  return undefined;
}

/** Counts GIF image descriptors; more than one frame means animated. */
function gifFrameCount(b: Uint8Array, limit = 2): number {
  // Header (6) + logical screen descriptor (7) + optional global colour table.
  if (b.length < 13) return 0;
  let i = 13;
  const packed = b[10] ?? 0;
  if (packed & 0x80) i += 3 * 2 ** ((packed & 0x07) + 1);
  let frames = 0;
  while (i < b.length) {
    const block = b[i];
    if (block === 0x3b) break; // trailer
    if (block === 0x21) {
      // Extension: introducer, label, then data sub-blocks.
      i += 2;
      while (i < b.length && b[i] !== 0) i += (b[i] ?? 0) + 1;
      i += 1;
    } else if (block === 0x2c) {
      frames += 1;
      if (frames >= limit) return frames;
      const flags = b[i + 9] ?? 0;
      i += 10;
      if (flags & 0x80) i += 3 * 2 ** ((flags & 0x07) + 1);
      i += 1; // LZW minimum code size
      while (i < b.length && b[i] !== 0) i += (b[i] ?? 0) + 1;
      i += 1;
    } else {
      break; // malformed
    }
  }
  return frames;
}

/** Whether a WebP file is animated (extended format with the animation flag). */
function webpIsAnimated(b: Uint8Array): boolean {
  return ascii(b, 12, "VP8X") && ((b[20] ?? 0) & 0x02) !== 0;
}

export function isAnimated(mimeType: string, bytes: Uint8Array): boolean {
  switch (mimeType) {
    case "image/gif":
      return gifFrameCount(bytes) > 1;
    case "image/webp":
      return webpIsAnimated(bytes);
    case "video/mp4":
    case "video/webm":
      return true;
    default:
      return false;
  }
}

export interface Dimensions {
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, i: number) => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const u16le = (b: Uint8Array, i: number) => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, i: number) => u16le(b, i) | ((b[i + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, i: number) => ((u16be(b, i) << 16) >>> 0) + u16be(b, i + 2);

function jpegDimensions(b: Uint8Array): Dimensions | undefined {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1] ?? 0;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // Start-of-frame markers carry the size; C4, C8 and CC are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    }
    i += 2 + u16be(b, i + 2);
  }
  return undefined;
}

function webpDimensions(b: Uint8Array): Dimensions | undefined {
  if (ascii(b, 12, "VP8X")) return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  if (ascii(b, 12, "VP8L")) {
    const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, "VP8 ")) return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  return undefined;
}

/** Pixel size read from the image header, without decoding. Undefined for video. */
export function imageDimensions(mimeType: string, bytes: Uint8Array): Dimensions | undefined {
  let d: Dimensions | undefined;
  switch (mimeType) {
    case "image/png":
      d = ascii(bytes, 12, "IHDR") ? { width: u32be(bytes, 16), height: u32be(bytes, 20) } : undefined;
      break;
    case "image/gif":
      d = bytes.length >= 10 ? { width: u16le(bytes, 6), height: u16le(bytes, 8) } : undefined;
      break;
    case "image/jpeg":
      d = jpegDimensions(bytes);
      break;
    case "image/webp":
      d = webpDimensions(bytes);
      break;
  }
  return d && d.width > 0 && d.height > 0 ? d : undefined;
}
