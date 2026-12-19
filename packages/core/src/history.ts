import { type Capture, RECENT_LIMIT, type Sighting, type UseEvent } from "./capture";

/**
 * The append-only parts of a record: other places it was kept from, and its
 * recent uses. They only grow (up to RECENT_LIMIT), so every merge (import,
 * sync, a duplicate save) is a union, and no side can lose the other's entries.
 */

const useKey = (e: UseEvent) => `${e.at}|${e.site ?? ""}|${e.replyTo ?? ""}`;
const sightingKey = (s: Sighting) => s.source.permalink;

function unionBy<T>(lists: ReadonlyArray<readonly T[]>, key: (t: T) => string, time: (t: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const list of lists) {
    for (const item of list) {
      const k = key(item);
      const existing = seen.get(k);
      // The same entry from two sides: keep the earlier one, it is the original.
      if (!existing || time(item) < time(existing)) seen.set(k, item);
    }
  }
  return [...seen.values()].sort((a, b) => time(a).localeCompare(time(b))).slice(-RECENT_LIMIT);
}

export const mergeUses = (...lists: ReadonlyArray<readonly UseEvent[]>): UseEvent[] => unionBy(lists, useKey, (e) => e.at);

export const mergeSightings = (...lists: ReadonlyArray<readonly Sighting[]>): Sighting[] =>
  unionBy(lists, sightingKey, (s) => s.seenAt);

/**
 * The capture with one more sighting, or undefined when the place is already
 * known (its own source, or an earlier sighting).
 */
export function withSighting(capture: Capture, sighting: Sighting): Capture | undefined {
  if (sighting.source.permalink === capture.source.permalink) return undefined;
  if (capture.sightings.some((s) => sightingKey(s) === sightingKey(sighting))) return undefined;
  return { ...capture, sightings: mergeSightings(capture.sightings, [sighting]), updatedAt: sighting.seenAt };
}
