import type { SeenFiles } from "@gonnakeepthis/library";
import { platform, updateValue } from "./platform";

/** Files earlier imports read on this device (packages/library bulk.ts seenKey -> content hash). Never synced. */
export const IMPORT_SEEN_KEY = "gonnakeepthis:import-seen";
/** About 2 MB at most; the oldest are forgotten first, which only means reading them once more. */
const MAX = 20_000;

export function importSeen(): SeenFiles {
  const read = async () => ((await platform().storage.get(IMPORT_SEEN_KEY))[IMPORT_SEEN_KEY] as Record<string, string> | undefined) ?? {};
  return {
    async get(keys) {
      const all = await read();
      return new Map(keys.flatMap((k) => (typeof all[k] === "string" ? [[k, all[k]] as const] : [])));
    },
    async add(entries) {
      await updateValue(IMPORT_SEEN_KEY, (stored) => {
        const all = { ...((stored as Record<string, string> | undefined) ?? {}) };
        for (const [key, hash] of entries) {
          delete all[key];
          all[key] = hash;
        }
        const keys = Object.keys(all);
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX))) delete all[key];
        return all;
      });
    },
  };
}
