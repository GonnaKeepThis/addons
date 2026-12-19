/**
 * Difference hash (dHash): shrink to 9x8 greyscale, compare each pixel with
 * its right neighbour. 64 bits, robust to rescaling, recompression, small
 * crops and watermark corners, which is how the same reaction reappears
 * across reposts. Encoded as 16 hex chars.
 */
export const DHASH_WIDTH = 9;
export const DHASH_HEIGHT = 8;

/** `gray` is DHASH_WIDTH x DHASH_HEIGHT luminance values, row by row. */
export function dHashFromGray(gray: ArrayLike<number>): string {
  if (gray.length !== DHASH_WIDTH * DHASH_HEIGHT) throw new Error(`expected ${DHASH_WIDTH * DHASH_HEIGHT} pixels`);
  let hex = "";
  for (let y = 0; y < DHASH_HEIGHT; y++) {
    let byte = 0;
    for (let x = 0; x < DHASH_WIDTH - 1; x++) {
      const i = y * DHASH_WIDTH + x;
      byte = (byte << 1) | ((gray[i] ?? 0) < (gray[i + 1] ?? 0) ? 1 : 0);
    }
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** RGBA pixels (canvas ImageData) to the greyscale input of dHashFromGray. */
export function rgbaToGray(rgba: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    out.push(0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0));
  }
  return out;
}

const POPCOUNT = Array.from({ length: 16 }, (_, n) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1));

/** Number of differing bits between two hashes of equal length. */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += POPCOUNT[parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16)] ?? 0;
  return d;
}

/** Up to this many differing bits out of 64 counts as the same picture. 10 grouped distinct memes drawn on one layout. */
export const VARIANT_THRESHOLD = 8;
