import type { CropKey, MadeCaption, MadeRecipe, MadeSticker } from "@gonnakeepthis/core";

/** What the maker needs to know about a source. */
export interface SourceInfo {
  width: number;
  height: number;
  durationMs: number;
}

export const SIZE_PRESETS = [
  { id: "small", label: "Small", width: 320 },
  { id: "medium", label: "Medium", width: 480 },
  { id: "large", label: "Large", width: 640 },
] as const;

/** Clip length picked when the maker opens. */
export const DEFAULT_CLIP_MS = 3000;
/** Longest clip the maker renders; past this a GIF is a video in the wrong format. */
export const MAX_CLIP_MS = 30_000;
/** GIF delays are in hundredths of a second, and browsers slow anything under 20 ms down to 100 ms. */
export const MIN_DELAY_MS = 20;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * A starting recipe: a few seconds around `atMs` (where the user paused),
 * medium size, 15 fps, looping. A short source is taken whole.
 */
export function defaultRecipe(source: SourceInfo, atMs = 0): MadeRecipe {
  const length = Math.min(DEFAULT_CLIP_MS, source.durationMs);
  const startMs = clamp(Math.round(atMs - length / 3), 0, Math.max(0, source.durationMs - length));
  return {
    startMs,
    endMs: startMs + length,
    fps: 15,
    width: Math.min(480, source.width),
    speed: 1,
    direction: "forward",
    plays: 0,
    colors: 256,
    dither: false,
    captions: [],
    stickers: [],
    format: "gif",
  };
}

/**
 * A starting recipe for a still: one frame, the picture's own width up to
 * 1080 pixels, saved as a picture.
 */
export function stillRecipe(source: Pick<SourceInfo, "width" | "durationMs">): MadeRecipe {
  return { ...defaultRecipe({ ...source, height: 1 }), startMs: 0, endMs: source.durationMs, fps: 10, width: Math.min(1080, source.width), format: "image" };
}

/** Width choices for a still: the picture as it is, or smaller. */
export const STILL_SIZES = [
  { id: "small", label: "Small", width: 480 },
  { id: "medium", label: "Medium", width: 800 },
  { id: "large", label: "Large", width: 1080 },
] as const;

/**
 * A stored recipe made to fit the source it is reopened on: times inside
 * the video, a width it can give. Older recipes get the newer fields' defaults.
 */
export function fitRecipe(recipe: MadeRecipe, source: SourceInfo): MadeRecipe {
  const startMs = clamp(recipe.startMs, 0, Math.max(0, source.durationMs - 100));
  const endMs = clamp(recipe.endMs, startMs + 100, Math.min(source.durationMs, startMs + MAX_CLIP_MS));
  return {
    ...recipe,
    startMs,
    endMs,
    width: Math.min(recipe.width, source.width),
    captions: recipe.captions ?? [],
    stickers: recipe.stickers ?? [],
    format: recipe.format ?? "gif",
    ...(recipe.cropKeys?.length ? { cropKeys: recipe.cropKeys.map((k) => fitCropKey(k, recipe.crop ?? FULL, source)).sort((a, b) => a.atMs - b.atMs) } : {}),
  };
}

type Share = { x: number; y: number; w: number; h: number };
const FULL: Share = { x: 0, y: 0, w: 1, h: 1 };

/** Ease in and out: a camera pan, not a slide. */
const ease = (t: number) => t * t * (3 - 2 * t);

/** Whether the crop moves: two or more points. */
export const cropMoves = (recipe: Pick<MadeRecipe, "cropKeys">) => (recipe.cropKeys?.length ?? 0) > 1;

/**
 * The crop at a source time, as shares. Before the first point it holds
 * the first, after the last the last; between two points it glides (eased),
 * or holds until a "cut" point.
 */
export function cropAt(recipe: Pick<MadeRecipe, "crop" | "cropKeys">, ms: number): Share {
  const keys = recipe.cropKeys;
  if (!keys?.length) return recipe.crop ?? FULL;
  if (ms <= keys[0]!.atMs) return keys[0]!;
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (ms > b.atMs) continue;
    const a = keys[i - 1]!;
    if (b.ease === "cut") return ms < b.atMs ? a : b;
    // Tracked points are close together and already smooth: straight lines between them.
    const t0 = b.atMs > a.atMs ? (ms - a.atMs) / (b.atMs - a.atMs) : 1;
    const t = a.tracked && b.tracked ? t0 : ease(t0);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t };
  }
  return keys[keys.length - 1]!;
}

/**
 * A crop point made to fit: the proportions of `shape` (in pixels), no
 * bigger than the source, inside it.
 */
export function fitCropKey<K extends Share>(key: K, shape: Share, source: Pick<SourceInfo, "width" | "height">): K {
  const aspect = (shape.w * source.width) / (shape.h * source.height);
  let w = clamp(key.w, 0.01, 1);
  let h = (w * source.width) / aspect / source.height;
  if (h > 1) {
    h = 1;
    w = (aspect * source.height) / source.width;
  }
  // Keeps the centre where it was asked for, then nudges it inside.
  const cx = key.x + key.w / 2;
  const cy = key.y + key.h / 2;
  return { ...key, w, h, x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h) };
}

/** Sets the crop at `atMs`: replaces a point within `near` ms, else adds one, kept sorted and in shape. */
export function setCropKey(recipe: MadeRecipe, atMs: number, box: Share, source: Pick<SourceInfo, "width" | "height">, near = 40): MadeRecipe {
  const shape = recipe.crop ?? FULL;
  const keys = [...(recipe.cropKeys ?? [])];
  const at = Math.round(atMs);
  const i = keys.findIndex((k) => Math.abs(k.atMs - at) <= near);
  const old = i >= 0 ? keys[i] : undefined;
  const key: CropKey = fitCropKey({ atMs: old?.atMs ?? at, x: box.x, y: box.y, w: box.w, h: box.h, ...(old?.ease ? { ease: old.ease } : {}) }, shape, source);
  if (i >= 0) keys[i] = key;
  else keys.push(key);
  keys.sort((a, b) => a.atMs - b.atMs);
  return { ...recipe, cropKeys: keys };
}

/** The crop in source pixels, at `ms` when the crop moves. A moving crop keeps fractions, so the glide has no stairs. */
export function cropRect(recipe: Pick<MadeRecipe, "crop" | "cropKeys">, source: Pick<SourceInfo, "width" | "height">, ms?: number) {
  if (ms !== undefined && cropMoves(recipe)) {
    const c = cropAt(recipe, ms);
    const w = Math.max(1, Math.min(source.width, c.w * source.width));
    const h = Math.max(1, Math.min(source.height, c.h * source.height));
    return { x: clamp(c.x * source.width, 0, source.width - w), y: clamp(c.y * source.height, 0, source.height - h), w, h };
  }
  const c = recipe.crop ?? FULL;
  const x = Math.round(clamp(c.x, 0, 1) * source.width);
  const y = Math.round(clamp(c.y, 0, 1) * source.height);
  const w = Math.max(1, Math.min(source.width - x, Math.round(c.w * source.width)));
  const h = Math.max(1, Math.min(source.height - y, Math.round(c.h * source.height)));
  return { x, y, w, h };
}

/**
 * The narrowest the crop gets in source pixels, over the whole clip. Below
 * the GIF's width the picture is being blown up and looks soft.
 */
export function narrowestCropPx(recipe: Pick<MadeRecipe, "crop" | "cropKeys">, source: Pick<SourceInfo, "width">): number {
  const shares = recipe.cropKeys?.length ? recipe.cropKeys.map((k) => k.w) : [(recipe.crop ?? FULL).w];
  return Math.round(Math.min(...shares) * source.width);
}

/** The GIF's size in pixels: the recipe's width (never upscaled), height from the crop. */
export function outputSize(recipe: Pick<MadeRecipe, "crop" | "width">, source: Pick<SourceInfo, "width" | "height">) {
  const crop = cropRect(recipe, source);
  const width = Math.max(2, Math.min(Math.round(recipe.width), crop.w));
  const height = Math.max(2, Math.round((width * crop.h) / crop.w));
  return { width, height };
}

export interface Schedule {
  /** Source time of each GIF frame, in play order. */
  times: number[];
  /** Delay of each GIF frame, multiples of 10 ms, summing to the right length. */
  delays: number[];
  /** Distinct source times, ascending: what has to be decoded. */
  unique: number[];
}

/**
 * Which source moments become frames. One GIF frame every 1000/fps ms of
 * playback, which covers `speed` times as much source time. Delays are
 * rounded to the 10 ms GIF grid with the error carried forward, so 15 fps
 * plays as 70, 60, 70 ms and keeps its length.
 */
export function frameSchedule(recipe: Pick<MadeRecipe, "startMs" | "endMs" | "fps" | "speed" | "direction">): Schedule {
  const start = Math.max(0, recipe.startMs);
  const end = Math.max(start, recipe.endMs);
  const fps = clamp(recipe.fps, 1, 50);
  const frameMs = 1000 / fps;
  const step = frameMs * clamp(recipe.speed, 0.1, 8);
  const forward: number[] = [];
  for (let t = start; t < end - 0.5 && forward.length < 2000; t += step) forward.push(Math.round(t));
  if (!forward.length) forward.push(Math.round(start));
  let times = forward;
  if (recipe.direction === "reverse") times = [...forward].reverse();
  // Back and forth without showing either end twice in a row.
  if (recipe.direction === "boomerang") times = forward.length > 2 ? [...forward, ...forward.slice(1, -1).reverse()] : forward;
  const delays: number[] = [];
  let shown = 0;
  for (let i = 0; i < times.length; i++) {
    const due = Math.round(((i + 1) * frameMs) / 10) * 10;
    const delay = Math.max(MIN_DELAY_MS, due - shown);
    delays.push(delay);
    shown += delay;
  }
  return { times, delays, unique: [...new Set(forward)].sort((a, b) => a - b) };
}

/** Captions on screen at a source time. A caption without times shows for the whole clip. */
export function captionsAt(captions: readonly MadeCaption[], ms: number): MadeCaption[] {
  return captions.filter((c) => c.text.trim() && (c.startMs === undefined || ms >= c.startMs) && (c.endMs === undefined || ms < c.endMs));
}

/** Stickers on screen at a source time. */
export function stickersAt(stickers: readonly MadeSticker[], ms: number): MadeSticker[] {
  return stickers.filter((s) => (s.startMs === undefined || ms >= s.startMs) && (s.endMs === undefined || ms < s.endMs));
}

/** GIF loop count for `plays`: 0 loops forever, 1 plays once, n plays n times. gifenc: -1 once, 0 forever, n extra rounds. */
export function repeatFor(plays: number): number {
  if (plays <= 0) return 0;
  if (plays === 1) return -1;
  return plays - 1;
}

/** The clip's playing time in ms, as the GIF will play it. */
export const playLengthMs = (schedule: Schedule) => schedule.delays.reduce((a, b) => a + b, 0);
