/**
 * Prepares a frame for the text reader when reading for search: finds the
 * lettering of one ink (light, dark, or yellow subtitles) as letter-sized
 * blobs that sit in rows, and hands the reader only that part of the
 * picture. Pure: RGBA pixels in, grey pixels out, no canvas.
 *
 * Why: a reader given the whole meme trips over the photo (a white panel
 * reads as one huge letter, hair and foliage as noise) and often finds
 * nothing. Kept letters only, it reads impact captions, labels, caption
 * bars, screenshots and subtitles alike.
 */

export type ReadingInk = "light" | "dark" | "yellow";

export const READING_INKS: readonly ReadingInk[] = ["light", "dark", "yellow"];

export interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Whether a pixel can be lettering of this ink. Dark text is often antialiased grey, so its bar is lower. */
export function isReadingInk(r: number, g: number, b: number, ink: ReadingInk): boolean {
  if (ink === "yellow") return r > 190 && g > 170 && b < 130 && r - b > 90;
  const lo = Math.min(r, g, b);
  const hi = Math.max(r, g, b);
  if (ink === "light") return hi - lo < 30 && lo > 200;
  return hi - lo < 45 && hi < 100;
}

interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  keep: boolean;
}

/** Blobs fewer than this are not text worth a read. */
const MIN_LETTERS = 3;

/**
 * The lettering of one ink: a mask of the kept blobs, how many, and the box
 * around them. Blobs count as letters when letter-sized, solid enough, and
 * with at least two neighbours of a similar height on the same row.
 */
export function letteringOf(frame: Frame, ink: ReadingInk): { mask: Uint8Array; letters: number; box?: { x: number; y: number; w: number; h: number } } {
  const { data, width: W, height: H } = frame;
  const n = W * H;
  const ink1 = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) ink1[p] = isReadingInk(data[i]!, data[i + 1]!, data[i + 2]!, ink) ? 1 : 0;

  // Connected blobs (4-neighbour), with an explicit stack.
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  const blobs: Blob[] = [];
  for (let p = 0; p < n; p++) {
    if (!ink1[p] || label[p]) continue;
    const id = blobs.length + 1;
    let sp = 0;
    stack[sp++] = p;
    label[p] = id;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0;
    while (sp) {
      const q = stack[--sp]!;
      const x = q % W;
      const y = (q - x) / W;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && ink1[q - 1] && !label[q - 1]) (label[q - 1] = id), (stack[sp++] = q - 1);
      if (x < W - 1 && ink1[q + 1] && !label[q + 1]) (label[q + 1] = id), (stack[sp++] = q + 1);
      if (y > 0 && ink1[q - W] && !label[q - W]) (label[q - W] = id), (stack[sp++] = q - W);
      if (y < H - 1 && ink1[q + W] && !label[q + W]) (label[q + W] = id), (stack[sp++] = q + W);
    }
    blobs.push({ x0, y0, x1, y1, area, keep: false });
  }

  // Letter-sized: not a speck, not a panel; small text merges into whole words, so wide is fine.
  const letterLike = blobs.filter((b) => {
    const w = b.x1 - b.x0 + 1;
    const h = b.y1 - b.y0 + 1;
    return h >= 6 && h <= H * 0.3 && w <= h * 15 && b.area >= 12 && b.area / (w * h) >= 0.12;
  });
  // In a row: two neighbours of a similar height, close by, on the same line.
  for (const b of letterLike) {
    const h = b.y1 - b.y0 + 1;
    const cy = (b.y0 + b.y1) / 2;
    let near = 0;
    for (const o of letterLike) {
      if (o === b) continue;
      const oh = o.y1 - o.y0 + 1;
      if (Math.abs((o.y0 + o.y1) / 2 - cy) >= 0.35 * h || oh <= 0.5 * h || oh >= 2 * h) continue;
      if (Math.max(o.x0 - b.x1, b.x0 - o.x1) < 1.5 * h && ++near >= 2) break;
    }
    b.keep = near >= 2;
  }

  const kept = new Uint8Array(blobs.length + 1);
  let letters = 0;
  let bx0 = W, by0 = H, bx1 = 0, by1 = 0;
  blobs.forEach((b, i) => {
    if (!b.keep) return;
    kept[i + 1] = 1;
    letters++;
    bx0 = Math.min(bx0, b.x0);
    by0 = Math.min(by0, b.y0);
    bx1 = Math.max(bx1, b.x1);
    by1 = Math.max(by1, b.y1);
  });
  const mask = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (label[p] && kept[label[p]!]) mask[p] = 1;
  return letters ? { mask, letters, box: { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 } } : { mask, letters };
}

/**
 * What to hand the reader for one ink, or undefined when the frame has no
 * lettering of it. On a plain ground (a caption bar, a screenshot) the grey
 * picture itself reads best; on a photo, only the kept letters, black on white.
 */
export function plateFor(frame: Frame, ink: ReadingInk): Frame | undefined {
  const { mask, letters, box } = letteringOf(frame, ink);
  if (letters < MIN_LETTERS || !box) return undefined;
  const { data, width: W, height: H } = frame;
  const pad = Math.round(box.h * 0.15 + 8);
  const x0 = Math.max(0, box.x - pad);
  const y0 = Math.max(0, box.y - pad);
  const w = Math.min(W - x0, box.w + 2 * pad);
  const h = Math.min(H - y0, box.h + 2 * pad);

  // How much of the box is plain ground of the opposite ink.
  let plain = 0;
  let seen = 0;
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      const i = ((y + y0) * W + x + x0) * 4;
      const lo = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
      const hi = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
      seen++;
      if (ink === "dark" ? lo > 215 && hi - lo < 25 : hi < 45 && hi - lo < 25) plain++;
    }
  const onPlainGround = plain / seen > 0.6;

  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const p = (y + y0) * W + x + x0;
      let v: number;
      if (onPlainGround) {
        const i = p * 4;
        v = Math.round(0.3 * data[i]! + 0.59 * data[i + 1]! + 0.11 * data[i + 2]!);
        if (ink !== "dark") v = 255 - v; // light letters on dark: turned to dark on light
      } else {
        v = mask[p] ? 0 : 255;
      }
      out[o] = out[o + 1] = out[o + 2] = v;
      out[o + 3] = 255;
    }
  return { data: out, width: w, height: h };
}

/** Long edge small pictures are scaled up to before reading: thin strokes survive the ink test. */
export const READING_EDGE = 900;

/** How much to scale a frame up before reading (1 = as it is). */
export function readingScale(width: number, height: number): number {
  const k = Math.min(3, READING_EDGE / Math.max(width, height));
  return k < 1.2 ? 1 : k;
}

/**
 * The reader's lines, tidied into what search keeps: unsure lines and
 * lines without a real word dropped, repeats (the same caption on three
 * frames) once, at most 2000 characters.
 */
export function tidyLines(lines: readonly { text: string; confidence: number }[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, " ").trim();
    if (line.confidence < 50 || !/[\p{L}\p{N}]{2,}/u.test(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out.join("\n").slice(0, 2000);
}
