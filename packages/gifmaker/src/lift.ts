import type { EraseArea } from "@gonnakeepthis/core";
import { MEME_FONT } from "./draw";
import type { FrameSource } from "./sources";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Rect = { x: number; y: number; w: number; h: number };
export type Ink = EraseArea["ink"];

/**
 * Whether a pixel is lettering of this ink: meme text is near-white (light)
 * or near-black (dark), and in both cases has almost no colour.
 */
export function isInk(r: number, g: number, b: number, ink: Ink): boolean {
  const lo = Math.min(r, g, b);
  const hi = Math.max(r, g, b);
  if (hi - lo >= 30) return false;
  return ink === "light" ? lo > 200 : hi < 55;
}

/**
 * The picture as black lettering on white, keeping only pixels of one ink.
 * Text readers trip on outlines and busy backgrounds; on this they read
 * meme lettering almost perfectly.
 */
export function inkForReading(rgba: Uint8ClampedArray, ink: Ink): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const v = isInk(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, ink) ? 0 : 255;
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

/** How far around the letters the outline reaches, from the height of the line. */
export const outlineReach = (lineHeightPx: number) => Math.max(2, Math.round(lineHeightPx * 0.11));

/**
 * Takes the lettering of one ink out of a rectangle (pixels of the picture),
 * with its outline, and fills the hole from the edges inwards, each pixel
 * the average of the known pixels around it. Fast and local; on a plain or
 * soft background it leaves no trace, on a busy one it smears a little.
 */
export function eraseInk(px: Uint8ClampedArray, width: number, height: number, rect: Rect, ink: Ink): number {
  const reach = outlineReach(rect.h);
  const x0 = Math.max(0, Math.floor(rect.x) - reach - 1);
  const y0 = Math.max(0, Math.floor(rect.y) - reach - 1);
  const x1 = Math.min(width - 1, Math.ceil(rect.x + rect.w) + reach + 1);
  const y1 = Math.min(height - 1, Math.ceil(rect.y + rect.h) + reach + 1);
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  if (W <= 2 || H <= 2) return 0;
  // 1. Lettering inside the rectangle.
  const seed = new Uint8Array(W * H);
  const rx0 = Math.max(x0, Math.floor(rect.x));
  const ry0 = Math.max(y0, Math.floor(rect.y));
  const rx1 = Math.min(x1, Math.ceil(rect.x + rect.w));
  const ry1 = Math.min(y1, Math.ceil(rect.y + rect.h));
  let any = false;
  for (let y = ry0; y <= ry1; y++)
    for (let x = rx0; x <= rx1; x++) {
      const i = (y * width + x) * 4;
      if (isInk(px[i]!, px[i + 1]!, px[i + 2]!, ink)) {
        seed[(y - y0) * W + (x - x0)] = 1;
        any = true;
      }
    }
  if (!any) return 0;
  // 2. Grown by the outline's reach (a square, in two passes).
  const row = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let last = -1e9;
    for (let x = 0; x < W; x++) {
      if (seed[y * W + x]) last = x;
      if (x - last <= reach) row[y * W + x] = 1;
    }
    last = 1e9;
    for (let x = W - 1; x >= 0; x--) {
      if (seed[y * W + x]) last = x;
      if (last - x <= reach) row[y * W + x] = 1;
    }
  }
  const mask = new Uint8Array(W * H);
  for (let x = 0; x < W; x++) {
    let last = -1e9;
    for (let y = 0; y < H; y++) {
      if (row[y * W + x]) last = y;
      if (y - last <= reach) mask[y * W + x] = 1;
    }
    last = 1e9;
    for (let y = H - 1; y >= 0; y--) {
      if (row[y * W + x]) last = y;
      if (last - y <= reach) mask[y * W + x] = 1;
    }
  }
  // 3. Filled from the edges in.
  const hole = mask.slice();
  let left = 0;
  for (const v of mask) left += v;
  const total = left;
  const next: number[] = [];
  while (left > 0) {
    next.length = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = y * W + x;
        if (!mask[k]) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          const gy = yy + y0;
          if (gy < 0 || gy >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const gx = xx + x0;
            if (gx < 0 || gx >= width || (dx === 0 && dy === 0)) continue;
            // Outside the work area counts as known.
            if (yy >= 0 && yy < H && xx >= 0 && xx < W && mask[yy * W + xx]) continue;
            const q = (gy * width + gx) * 4;
            r += px[q]!;
            g += px[q + 1]!;
            b += px[q + 2]!;
            n++;
          }
        }
        if (n >= 2) next.push(k, r / n, g / n, b / n);
      }
    if (!next.length) break;
    for (let j = 0; j < next.length; j += 4) {
      const k = next[j]!;
      const q = ((Math.floor(k / W) + y0) * width + (k % W) + x0) * 4;
      px[q] = next[j + 1]!;
      px[q + 1] = next[j + 2]!;
      px[q + 2] = next[j + 3]!;
      mask[k] = 0;
    }
    left -= next.length / 4;
  }
  smoothHole(px, width, x0, y0, W, H, hole, reach);
  return total;
}

/**
 * The peel leaves streaks; a blur over the filled hole takes them out, and
 * grain like the picture's own keeps it from looking like a smudge. The
 * grain is the same on every run, so the preview and the export match.
 */
function smoothHole(px: Uint8ClampedArray, width: number, x0: number, y0: number, W: number, H: number, hole: Uint8Array, reach: number) {
  const r = Math.max(2, reach);
  const at = (x: number, y: number) => ((y + y0) * width + x + x0) * 4;
  // Grain of the picture right around the hole: how much neighbours differ.
  let diff = 0;
  let count = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W - 1; x++) {
      const k = y * W + x;
      if (hole[k] || hole[k + 1]) continue;
      const a = at(x, y);
      const b = a + 4;
      diff += Math.abs(px[a]! + px[a + 1]! + px[a + 2]! - px[b]! - px[b + 1]! - px[b + 2]!) / 3;
      count++;
    }
  const grain = count ? Math.min(40, diff / count) : 0;
  // Box blur of the hole, from a summed table of the work area.
  const sums = new Float64Array((W + 1) * (H + 1) * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const q = at(x, y);
      for (let c = 0; c < 3; c++) {
        const i = ((y + 1) * (W + 1) + x + 1) * 3 + c;
        sums[i] = px[q + c]! + sums[i - 3]! + sums[i - (W + 1) * 3]! - sums[i - (W + 2) * 3]!;
      }
    }
  let seed = 0x9e3779b9;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!hole[y * W + x]) continue;
      const xa = Math.max(0, x - r);
      const xb = Math.min(W, x + r + 1);
      const ya = Math.max(0, y - r);
      const yb = Math.min(H, y + r + 1);
      const n = (xb - xa) * (yb - ya);
      const noise = (rand() + rand() - 1) * grain * 1.2;
      const q = at(x, y);
      for (let c = 0; c < 3; c++) {
        const s = sums[(yb * (W + 1) + xb) * 3 + c]! - sums[(ya * (W + 1) + xb) * 3 + c]! - sums[(yb * (W + 1) + xa) * 3 + c]! + sums[(ya * (W + 1) + xa) * 3 + c]!;
        px[q + c] = s / n + noise;
      }
    }
}

/** Applies erase areas (shares of the picture) to a frame's pixels. */
export function eraseAreas(px: Uint8ClampedArray, width: number, height: number, areas: readonly EraseArea[]): void {
  for (const a of areas) eraseInk(px, width, height, { x: a.x * width, y: a.y * height, w: a.w * width, h: a.h * height }, a.ink);
}

/**
 * A source with text taken off: every frame is drawn whole, its erase areas
 * filled, then cropped and scaled like the source would be. Frames are
 * remembered (a still has one), so playing and exporting stay quick.
 * `areas` can change; the remembered frames go with it.
 */
export class ErasedSource implements FrameSource {
  private areasKey = "[]";
  private list: readonly EraseArea[] = [];
  private frames = new Map<number, OffscreenCanvas>();

  constructor(readonly inner: FrameSource) {}

  get kind() {
    return this.inner.kind;
  }
  get width() {
    return this.inner.width;
  }
  get height() {
    return this.inner.height;
  }
  get durationMs() {
    return this.inner.durationMs;
  }
  get mimeType(): string | undefined {
    return (this.inner as { mimeType?: string }).mimeType;
  }

  get areas(): readonly EraseArea[] {
    return this.list;
  }
  set areas(next: readonly EraseArea[] | undefined) {
    const key = JSON.stringify(next ?? []);
    if (key === this.areasKey) return;
    this.areasKey = key;
    this.list = next ?? [];
    this.frames.clear();
  }

  async drawAt(ctx: Ctx, ms: number, crop: Rect, width: number, height: number): Promise<void> {
    if (!this.list.length) return this.inner.drawAt(ctx, ms, crop, width, height);
    const key = this.inner.kind === "still" ? 0 : Math.round(ms);
    let frame = this.frames.get(key);
    if (!frame) {
      const { width: W, height: H } = this.inner;
      frame = new OffscreenCanvas(W, H);
      const g = frame.getContext("2d", { willReadFrequently: true })!;
      await this.inner.drawAt(g, ms, { x: 0, y: 0, w: W, h: H }, W, H);
      const data = g.getImageData(0, 0, W, H);
      eraseAreas(data.data, W, H, this.list);
      g.putImageData(data, 0, 0);
      if (this.frames.size > 120) this.frames.delete(this.frames.keys().next().value!);
      this.frames.set(key, frame);
    }
    ctx.drawImage(frame, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  }

  dispose(): void {
    this.frames.clear();
    this.inner.dispose();
  }
}

/**
 * The meme font size (pixels) whose capitals stand as tall as a line of
 * found text, so the caption that replaces it looks the same size.
 */
export function sizeForCapHeight(ctx: Ctx, capPx: number): number {
  ctx.save();
  ctx.font = `100px ${MEME_FONT}`;
  const m = ctx.measureText("H");
  ctx.restore();
  const ratio = m.actualBoundingBoxAscent > 0 ? m.actualBoundingBoxAscent / 100 : 0.79;
  return capPx / ratio;
}

/**
 * Puts a picture's areas back from a cleaned copy of it (same size), with a
 * soft edge, and leaves every other pixel exactly as it was. A model that
 * rewrites the whole picture to clean one line drifts elsewhere (faces,
 * grain, colours); only what it was asked to fix is taken from it.
 */
export function pasteAreas(base: Uint8ClampedArray, patch: Uint8ClampedArray, width: number, height: number, areas: readonly EraseArea[]): void {
  for (const a of areas) {
    const hPx = a.h * height;
    const grow = outlineReach(hPx) + 2;
    const feather = Math.max(2, Math.round(hPx * 0.12));
    const x0 = a.x * width - grow;
    const y0 = a.y * height - grow;
    const x1 = (a.x + a.w) * width + grow;
    const y1 = (a.y + a.h) * height + grow;
    for (let y = Math.max(0, Math.floor(y0 - feather)); y < Math.min(height, Math.ceil(y1 + feather)); y++)
      for (let x = Math.max(0, Math.floor(x0 - feather)); x < Math.min(width, Math.ceil(x1 + feather)); x++) {
        // Distance outside the grown rectangle: 0 inside, fading to nothing over `feather`.
        const dx = Math.max(x0 - x, 0, x - x1);
        const dy = Math.max(y0 - y, 0, y - y1);
        const t = 1 - Math.min(1, Math.hypot(dx, dy) / feather);
        if (t <= 0) continue;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) base[i + c] = base[i + c]! * (1 - t) + patch[i + c]! * t;
      }
  }
}
