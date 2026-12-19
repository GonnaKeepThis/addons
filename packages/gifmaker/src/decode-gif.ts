import { decompressFrames, parseGIF, type ParsedFrame } from "gifuct-js";

export interface DecodedGif {
  width: number;
  height: number;
  durationMs: number;
  /** Whole-picture RGBA per frame, with when it starts. */
  frames: Array<{ rgba: Uint8ClampedArray; startMs: number; delayMs: number }>;
}

/** Browsers play a delay under 20 ms (often written as 0) at 100 ms. */
export const playedDelay = (delayMs: number) => (delayMs < 20 ? 100 : delayMs);

/** Most frames decoded; past this a GIF is too long for the maker anyway. */
const MAX_FRAMES = 1500;

/**
 * Decodes every frame of a GIF into full pictures, following each frame's
 * disposal like a browser does. Pure JS, so it works the same in Firefox,
 * which has no ImageDecoder.
 */
export function decodeGif(bytes: ArrayBuffer): DecodedGif {
  const parsed = parseGIF(bytes);
  const width = parsed.lsd.width;
  const height = parsed.lsd.height;
  if (!width || !height) throw new Error("not a GIF the maker can read");
  const raw = decompressFrames(parsed, true).slice(0, MAX_FRAMES);
  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames: DecodedGif["frames"] = [];
  let t = 0;
  let restore: Uint8ClampedArray | undefined;
  let lastDispose: { type: number; dims: ParsedFrame["dims"] } | undefined;
  for (const f of raw) {
    // The previous frame's disposal happens before this one is drawn.
    if (lastDispose?.type === 2) clearRect(canvas, width, height, lastDispose.dims);
    else if (lastDispose?.type === 3 && restore) canvas.set(restore);
    restore = f.disposalType === 3 ? new Uint8ClampedArray(canvas) : undefined;
    blit(canvas, width, height, f);
    const delayMs = playedDelay(f.delay);
    frames.push({ rgba: new Uint8ClampedArray(canvas), startMs: t, delayMs });
    t += delayMs;
    lastDispose = { type: f.disposalType, dims: f.dims };
  }
  if (!frames.length) throw new Error("the GIF has no frames");
  return { width, height, durationMs: t, frames };
}

function clearRect(canvas: Uint8ClampedArray, width: number, height: number, d: ParsedFrame["dims"]) {
  for (let y = Math.max(0, d.top); y < Math.min(height, d.top + d.height); y++) {
    const from = (y * width + Math.max(0, d.left)) * 4;
    const to = (y * width + Math.min(width, d.left + d.width)) * 4;
    canvas.fill(0, from, to);
  }
}

function blit(canvas: Uint8ClampedArray, width: number, height: number, f: ParsedFrame) {
  const { patch, dims } = f;
  for (let y = 0; y < dims.height; y++) {
    const cy = dims.top + y;
    if (cy < 0 || cy >= height) continue;
    for (let x = 0; x < dims.width; x++) {
      const cx = dims.left + x;
      if (cx < 0 || cx >= width) continue;
      const s = (y * dims.width + x) * 4;
      if (patch[s + 3] === 0) continue;
      const o = (cy * width + cx) * 4;
      canvas[o] = patch[s]!;
      canvas[o + 1] = patch[s + 1]!;
      canvas[o + 2] = patch[s + 2]!;
      canvas[o + 3] = 255;
    }
  }
}

/** The frame showing at a time; times past the end wrap around. */
export function gifFrameAt(gif: DecodedGif, ms: number): DecodedGif["frames"][number] {
  const t = gif.durationMs ? ((ms % gif.durationMs) + gif.durationMs) % gif.durationMs : 0;
  let lo = 0;
  let hi = gif.frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (gif.frames[mid]!.startMs <= t) lo = mid;
    else hi = mid - 1;
  }
  return gif.frames[lo]!;
}
