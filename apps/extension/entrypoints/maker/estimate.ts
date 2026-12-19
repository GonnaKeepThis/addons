import type { MadeRecipe } from "@gonnakeepthis/core";
import { clipPalette, drawFrame, type FrameSource, frameSchedule, GifWriter, outputSize, paletteColors, playLengthMs, renderStill, repeatFor } from "@gonnakeepthis/gifmaker";

/** Chat limits worth knowing, smallest first. */
export const LIMITS = [
  { name: "Discord", bytes: 10 * 1024 * 1024 },
  { name: "WhatsApp", bytes: 16 * 1024 * 1024 },
  { name: "Slack", bytes: 50 * 1024 * 1024 },
] as const;

export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Guesses the finished size by encoding three frames of the clip: the
 * first frame's cost plus the average cost of a following frame, times the
 * number of frames. Videos: their bitrate times the length.
 */
export async function estimateSize(source: FrameSource, recipe: MadeRecipe, signal?: AbortSignal): Promise<number> {
  if (recipe.format === "image") return (await renderStill(source, recipe)).file.size;
  const schedule = frameSchedule(recipe);
  const { width, height } = outputSize(recipe, source);
  if (recipe.format === "video") {
    const fps = 1000 / (playLengthMs(schedule) / schedule.times.length);
    const bitrate = Math.min(8e6, Math.max(4e5, width * height * fps * 0.14));
    // Encoders land well under their target on simple clips.
    return Math.round(((bitrate * 0.6) / 8) * (playLengthMs(schedule) / 1000));
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return 0;
  const u = schedule.unique;
  const picks = [u[0]!, u[Math.min(u.length - 1, 1)]!, u[Math.floor(u.length / 2)]!];
  const frames: Uint8ClampedArray[] = [];
  for (const ms of picks) {
    if (signal?.aborted) return 0;
    await drawFrame(source, recipe, ctx, ms, width, height);
    frames.push(ctx.getImageData(0, 0, width, height).data);
  }
  const writer = new GifWriter({ width, height, colors: recipe.colors, dither: recipe.dither, repeat: repeatFor(recipe.plays) }, clipPalette(frames, paletteColors(recipe.colors)));
  writer.write(writer.index(frames[0]!), 70);
  const first = writer.size;
  writer.write(writer.index(frames[1]!), 70);
  const neighbour = writer.size - first;
  writer.write(writer.index(frames[2]!), 70);
  const far = writer.size - first - neighbour;
  // Neighbouring frames share most pixels; a mix of the two costs is closer to a real clip.
  const perFrame = neighbour * 0.7 + far * 0.3;
  return Math.round(first + perFrame * (schedule.times.length - 1));
}
