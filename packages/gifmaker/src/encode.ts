/// <reference path="./gifenc.d.ts" />
import { applyPalette, GIFEncoder, quantize, type Palette } from "gifenc";

/** Pixels fed to the quantizer at most; more only costs time. */
const PALETTE_SAMPLE_PIXELS = 400_000;

export interface EncoderOptions {
  width: number;
  height: number;
  /** 2–256. One slot goes to transparency when frames are diffed. */
  colors: number;
  dither: boolean;
  /** gifenc repeat: -1 once, 0 forever, n extra rounds (see repeatFor). */
  repeat: number;
}

/**
 * One palette for the whole clip, from pixels of a few frames. Per-frame
 * palettes make flat areas shimmer from one frame to the next; a shared one
 * keeps them still and lets unchanged pixels be skipped.
 */
export function clipPalette(samples: readonly Uint8ClampedArray[], colors: number): Palette {
  const total = samples.reduce((n, s) => n + s.length / 4, 0);
  const stride = Math.max(1, Math.ceil(total / PALETTE_SAMPLE_PIXELS));
  const out = new Uint8ClampedArray(Math.ceil(total / stride) * 4 + 4);
  let o = 0;
  let k = 0;
  for (const s of samples) {
    for (let i = 0; i < s.length; i += 4, k++) {
      if (k % stride) continue;
      out[o++] = s[i]!;
      out[o++] = s[i + 1]!;
      out[o++] = s[i + 2]!;
      out[o++] = 255;
    }
  }
  return quantize(out.subarray(0, o), Math.max(2, Math.min(256, colors)));
}

// 4x4 Bayer matrix, values 0..15.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * Ordered dithering: a fixed pattern of small offsets before the colours are
 * snapped to the palette, so gradients come out as fine texture instead of
 * bands. Fixed (not error diffusion), so still areas stay still between frames.
 */
export function ditherInPlace(rgba: Uint8ClampedArray, width: number, colors: number): void {
  const spread = 256 / Math.cbrt(Math.max(2, colors));
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const x = p % width;
    const y = (p / width) | 0;
    const d = ((BAYER[(y & 3) * 4 + (x & 3)]! + 0.5) / 16 - 0.5) * spread;
    rgba[i] = rgba[i]! + d;
    rgba[i + 1] = rgba[i + 1]! + d;
    rgba[i + 2] = rgba[i + 2]! + d;
  }
}

/**
 * Builds a GIF a frame at a time. After the first frame, pixels that look the
 * same as what is already on screen are written as transparent, which costs
 * almost nothing after compression: a talking head on a still background
 * shrinks a lot, with no visible change.
 */
export class GifWriter {
  private readonly gif = GIFEncoder();
  private readonly palette: Palette;
  private readonly transparentIndex: number;
  private previous: Uint8Array | undefined;
  private count = 0;

  constructor(
    private readonly options: EncoderOptions,
    palette: Palette,
  ) {
    // The palette never holds more than colors - 1 entries when it comes from
    // clipPalette(colors - 1); the next slot is the transparent one.
    this.palette = palette.length < 256 ? [...palette, [0, 0, 0]] : palette.slice(0, 255).concat([[0, 0, 0]]);
    this.transparentIndex = this.palette.length - 1;
  }

  /** Maps a frame's pixels to the palette (dithering when asked). Usable ahead of writing, e.g. to cache. */
  index(rgba: Uint8ClampedArray): Uint8Array {
    const pixels = this.options.dither ? new Uint8ClampedArray(rgba) : rgba;
    if (this.options.dither) ditherInPlace(pixels, this.options.width, this.palette.length - 1);
    return applyPalette(pixels, this.palette.slice(0, this.transparentIndex));
  }

  /** Writes an indexed frame (from index()). */
  write(indexed: Uint8Array, delayMs: number): void {
    const { width, height, repeat } = this.options;
    if (!this.previous) {
      this.gif.writeFrame(indexed, width, height, { palette: this.palette, delay: delayMs, repeat, dispose: 1 });
      this.previous = indexed;
    } else {
      const out = new Uint8Array(indexed.length);
      const prev = this.previous;
      let changed = 0;
      for (let i = 0; i < indexed.length; i++) {
        if (indexed[i] === prev[i]) out[i] = this.transparentIndex;
        else {
          out[i] = indexed[i]!;
          changed++;
        }
      }
      // A frame with nothing new still needs its delay; one pixel keeps it valid everywhere.
      if (!changed) out[0] = indexed[0]!;
      this.gif.writeFrame(out, width, height, { delay: delayMs, transparent: true, transparentIndex: this.transparentIndex, dispose: 1 });
      this.previous = indexed;
    }
    this.count++;
  }

  get frames(): number {
    return this.count;
  }

  /** Bytes written so far, for a running size estimate. */
  get size(): number {
    return this.gif.bytesView().length;
  }

  finish(): Uint8Array<ArrayBuffer> {
    this.gif.finish();
    return new Uint8Array(this.gif.bytes());
  }
}

/** The palette size to ask clipPalette for, leaving room for the transparent slot. */
export const paletteColors = (colors: number) => Math.max(2, Math.min(255, colors - 1));
