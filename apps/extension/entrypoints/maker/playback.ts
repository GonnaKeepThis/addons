import type { MadeRecipe } from "@gonnakeepthis/core";

/* One rule for where playback starts and where the playhead goes, for Space, Play and every change of the section. */

type Span = Pick<MadeRecipe, "startMs" | "endMs">;

/** Where playback starts: the playhead when it is inside the section (not at its very end), else the section's start. */
export function playFrom(ms: number, r: Span): number {
  return ms >= r.startMs && ms < r.endMs - 30 ? ms : r.startMs;
}

/**
 * Where the playhead goes when the section changes. Moved as a whole: the
 * playhead moves with it. Otherwise it stays if it is still inside, and
 * goes to the start if it is not.
 */
export function playheadAfter(ms: number, old: Span, now: Span): number {
  const moved = now.endMs - now.startMs === old.endMs - old.startMs && now.startMs !== old.startMs;
  if (moved && ms >= old.startMs && ms <= old.endMs) return ms + (now.startMs - old.startMs);
  return ms >= now.startMs && ms <= now.endMs ? ms : now.startMs;
}

/** The scheduled clock at the frame nearest `ms` (its first showing), so scheduled play starts there too, in any direction. */
export function clockAt(s: { times: number[]; delays: number[] }, ms: number): number {
  let best = 0;
  for (let i = 1; i < s.times.length; i++) if (Math.abs(s.times[i]! - ms) < Math.abs(s.times[best]! - ms)) best = i;
  let clock = 0;
  for (let i = 0; i < best; i++) clock += s.delays[i] ?? 0;
  return clock;
}
