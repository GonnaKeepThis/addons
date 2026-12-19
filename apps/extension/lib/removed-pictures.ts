import type { RemovedPictures } from "@gonnakeepthis/library";
import { platform, updateValue } from "./platform";

/**
 * Pictures the person took out of the library on this device, by content
 * hash, with when (packages/library removed.ts). Imports leave them out
 * unless the person asks for them back. Never synced: another device knows
 * what it brought in itself, and sync carries the removal.
 */
export const REMOVED_KEY = "gonnakeepthis:removed";
/** About 1.5 MB at most; the oldest are forgotten first. */
const MAX = 20_000;

export function removedPictures(): RemovedPictures {
  const read = async () => ((await platform().storage.get(REMOVED_KEY))[REMOVED_KEY] as Record<string, number> | undefined) ?? {};
  return {
    async has(hashes) {
      const all = await read();
      return new Set(hashes.filter((h) => typeof all[h] === "number"));
    },
    async add(hashes) {
      if (!hashes.length) return;
      const now = Date.now();
      await updateValue(REMOVED_KEY, (stored) => {
        const all = { ...((stored as Record<string, number> | undefined) ?? {}) };
        for (const hash of hashes) {
          delete all[hash];
          all[hash] = now;
        }
        const keys = Object.keys(all);
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX))) delete all[key];
        return all;
      });
    },
    async forget(hashes) {
      if (!hashes.length) return;
      await updateValue(REMOVED_KEY, (stored) => {
        const all = { ...((stored as Record<string, number> | undefined) ?? {}) };
        for (const hash of hashes) delete all[hash];
        return all;
      });
    },
  };
}
