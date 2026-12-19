import type { MadeRecipe } from "@gonnakeepthis/core";
import { areasAt, drawAreas } from "./areas";
import { drawCaptions, drawStickers } from "./draw";
import { clipPalette, GifWriter, paletteColors } from "./encode";
import { captionsAt, cropRect, frameSchedule, outputSize, repeatFor, stickersAt } from "./recipe";
import type { FrameSource } from "./sources";

export interface RenderProgress {
  /** 0..1 */
  done: number;
  stage: "palette" | "frames" | "writing";
}

export interface RenderResult {
  file: Blob;
  width: number;
  height: number;
  frames: number;
  durationMs: number;
}

/** Frames sampled for the shared palette. */
const PALETTE_FRAMES = 8;

/** Draws one output frame (picture plus the captions on screen then) onto a canvas. */
export async function drawFrame(
  source: FrameSource,
  recipe: MadeRecipe,
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ms: number,
  width: number,
  height: number,
): Promise<void> {
  ctx.clearRect(0, 0, width, height);
  await source.drawAt(ctx, ms, cropRect(recipe, source, ms), width, height);
  drawAreas(ctx, areasAt(recipe.areas, ms), width, height);
  drawStickers(ctx, stickersAt(recipe.stickers, ms), width, height);
  drawCaptions(ctx, captionsAt(recipe.captions, ms), width, height);
}

const yieldToPage = () => new Promise((r) => setTimeout(r, 0));

/**
 * Renders a recipe to a GIF. Each distinct source moment is decoded once
 * (a boomerang reuses its frames), a palette is taken from a spread of
 * frames first, and progress is reported as it goes.
 */
export async function renderGif(
  source: FrameSource,
  recipe: MadeRecipe,
  options: { onProgress?: (p: RenderProgress) => void; signal?: AbortSignal } = {},
): Promise<RenderResult> {
  const { width, height } = outputSize(recipe, source);
  const schedule = frameSchedule(recipe);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2D canvas available");
  const abort = () => {
    if (options.signal?.aborted) throw new DOMException("cancelled", "AbortError");
  };
  const grab = async (ms: number) => {
    await drawFrame(source, recipe, ctx, ms, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };

  // 1. Palette from frames spread over the clip.
  const picks = [...new Set(Array.from({ length: Math.min(PALETTE_FRAMES, schedule.unique.length) }, (_, i) =>
    schedule.unique[Math.floor((i * (schedule.unique.length - 1)) / Math.max(1, Math.min(PALETTE_FRAMES, schedule.unique.length) - 1))]!,
  ))];
  const samples: Uint8ClampedArray[] = [];
  for (const [i, ms] of picks.entries()) {
    abort();
    samples.push(await grab(ms));
    options.onProgress?.({ stage: "palette", done: (i + 1) / picks.length });
  }
  const palette = clipPalette(samples, paletteColors(recipe.colors));
  const writer = new GifWriter({ width, height, colors: recipe.colors, dither: recipe.dither, repeat: repeatFor(recipe.plays) }, palette);

  // 2. Each distinct moment, indexed once.
  const indexed = new Map<number, Uint8Array>();
  for (const [i, ms] of schedule.unique.entries()) {
    abort();
    indexed.set(ms, writer.index(await grab(ms)));
    options.onProgress?.({ stage: "frames", done: (i + 1) / schedule.unique.length });
    if (i % 4 === 3) await yieldToPage();
  }

  // 3. Written in play order.
  for (const [i, ms] of schedule.times.entries()) {
    abort();
    writer.write(indexed.get(ms)!, schedule.delays[i]!);
    if (i % 8 === 7) {
      options.onProgress?.({ stage: "writing", done: (i + 1) / schedule.times.length });
      await yieldToPage();
    }
  }
  const bytes = writer.finish();
  return {
    file: new Blob([bytes], { type: "image/gif" }),
    width,
    height,
    frames: schedule.times.length,
    durationMs: schedule.delays.reduce((a, b) => a + b, 0),
  };
}

/**
 * Renders a still: one frame with its text and stickers. A JPEG source
 * stays a JPEG (photos), anything else becomes a PNG (sharp edges, see-through).
 */
export async function renderStill(
  source: FrameSource & { mimeType?: string },
  recipe: MadeRecipe,
  options: { onProgress?: (p: RenderProgress) => void; signal?: AbortSignal } = {},
): Promise<RenderResult> {
  const { width, height } = outputSize(recipe, source);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas available");
  await drawFrame(source, recipe, ctx, recipe.startMs, width, height);
  const type = source.mimeType === "image/jpeg" ? "image/jpeg" : "image/png";
  const file = await canvas.convertToBlob(type === "image/jpeg" ? { type, quality: 0.92 } : { type });
  options.onProgress?.({ stage: "writing", done: 1 });
  return { file, width, height, frames: 1, durationMs: 0 };
}
