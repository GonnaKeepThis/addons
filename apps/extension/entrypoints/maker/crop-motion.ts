import type { CropKey, MadeRecipe } from "@gonnakeepthis/core";
import { cropAt, fitCropKey, setCropKey } from "@gonnakeepthis/gifmaker";

export type Box = { x: number; y: number; w: number; h: number };
const FULL: Box = { x: 0, y: 0, w: 1, h: 1 };
type Size = { width: number; height: number };

/** Two points closer than this are the same point. */
export const NEAR_MS = 60;

/** The crop shown at a moment: the moving crop there, else the one crop. */
export const boxAt = (r: MadeRecipe, ms: number): Box => (r.cropKeys?.length ? cropAt(r, ms) : (r.crop ?? FULL));

/** The point at (or right next to) a moment. */
export const keyNear = (r: MadeRecipe, ms: number): number => r.cropKeys?.findIndex((k) => Math.abs(k.atMs - ms) <= NEAR_MS) ?? -1;

/**
 * The box dragged at `ms`. With no points yet it edits the one crop, unless
 * the crop was last set at another moment: then that becomes the first point
 * and this the second, and the crop starts moving.
 */
export function dragCrop(r: MadeRecipe, ms: number, box: Box, source: Size, setAt: number | undefined): MadeRecipe {
  if (r.cropKeys?.length) return setCropKey(r, ms, box, source, NEAR_MS);
  if (r.crop && setAt !== undefined && Math.abs(ms - setAt) > NEAR_MS * 2) {
    const first: CropKey = { atMs: Math.round(setAt), ...r.crop };
    return setCropKey({ ...r, cropKeys: [first] }, ms, box, source, NEAR_MS);
  }
  const { cropKeys: _k, ...rest } = r;
  return { ...rest, crop: box };
}

/** Removes a point; with one left the crop stops moving and stays there. */
export function removeKey(r: MadeRecipe, index: number): MadeRecipe {
  const keys = (r.cropKeys ?? []).filter((_, i) => i !== index);
  if (keys.length > 1) return { ...r, cropKeys: keys };
  const { cropKeys: _k, ...rest } = r;
  const last = keys[0];
  return last ? { ...rest, crop: { x: last.x, y: last.y, w: last.w, h: last.h } } : rest;
}

export function setEase(r: MadeRecipe, index: number, ease: "glide" | "cut"): MadeRecipe {
  const keys = [...(r.cropKeys ?? [])];
  const k = keys[index];
  if (!k) return r;
  const { ease: _e, ...rest } = k;
  keys[index] = ease === "cut" ? { ...rest, ease } : rest;
  return { ...r, cropKeys: keys };
}

/** Moves a point in time, never past its neighbours. */
export function moveKey(r: MadeRecipe, index: number, ms: number): MadeRecipe {
  const keys = [...(r.cropKeys ?? [])];
  const k = keys[index];
  if (!k) return r;
  const lo = (keys[index - 1]?.atMs ?? -Infinity) + 20;
  const hi = (keys[index + 1]?.atMs ?? Infinity) - 20;
  keys[index] = { ...k, atMs: Math.round(Math.min(hi, Math.max(lo, Math.max(0, ms)))) };
  return { ...r, cropKeys: keys };
}

/** A new shape for the crop (an aspect chip): every point keeps its centre and takes the new proportions. */
export function reshape(r: MadeRecipe, crop: Box, source: Size): MadeRecipe {
  if (!r.cropKeys?.length) return { ...r, crop };
  return { ...r, crop, cropKeys: r.cropKeys.map((k) => fitCropKey({ ...k, w: crop.w, h: crop.h, x: k.x + k.w / 2 - crop.w / 2, y: k.y + k.h / 2 - crop.h / 2 }, crop, source)) };
}

/** The span "follow this" fills from `ms`: up to the points set by hand on either side, else the clip's ends. */
export function followSpan(r: MadeRecipe, ms: number, forwardOnly = false): { startMs: number; endMs: number } {
  const hand = (r.cropKeys ?? []).filter((k) => !k.tracked && Math.abs(k.atMs - ms) > NEAR_MS);
  const before = hand.filter((k) => k.atMs < ms).at(-1)?.atMs;
  const after = hand.find((k) => k.atMs > ms)?.atMs;
  return { startMs: forwardOnly ? ms : Math.max(r.startMs, before ?? r.startMs), endMs: Math.min(r.endMs, after ?? r.endMs) };
}

/**
 * A track put in place: what was inside the span goes, the box the user
 * placed stays as a point set by hand, and the track fills the rest.
 */
export function mergeTrack(r: MadeRecipe, span: { startMs: number; endMs: number }, at: number, box: Box, tracked: CropKey[]): MadeRecipe {
  const shape = r.crop ?? FULL;
  const kept = (r.cropKeys ?? []).filter((k) => (k.atMs <= span.startMs || k.atMs >= span.endMs) && Math.abs(k.atMs - at) > NEAR_MS);
  const hand: CropKey = { atMs: Math.round(at), x: box.x, y: box.y, w: shape.w, h: shape.h };
  const near = (ms: number) => [...kept, hand].some((k) => Math.abs(k.atMs - ms) <= NEAR_MS / 2);
  const fill = tracked.filter((k) => k.atMs > span.startMs && k.atMs < span.endMs && !near(k.atMs));
  const keys = [...kept, hand, ...fill].sort((a, b) => a.atMs - b.atMs);
  return { ...r, cropKeys: keys };
}

/** Where tracked points run, as spans in source time, for the lane. */
export function trackedRuns(keys: readonly CropKey[]): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!;
    const touches = k.tracked || keys[i + 1]?.tracked;
    if (!touches) continue;
    const next = keys[i + 1];
    const last = runs.at(-1);
    const to = next && (k.tracked || next.tracked) ? next.atMs : k.atMs;
    if (last && last.to >= k.atMs) last.to = Math.max(last.to, to);
    else runs.push({ from: k.atMs, to });
  }
  return runs;
}
