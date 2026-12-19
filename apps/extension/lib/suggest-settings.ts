import { addPick, emptyStats, SuggestStats } from "@gonnakeepthis/library";
import { z } from "zod";
import { type KeyValueStore, platform } from "./platform";
import { updateIn } from "./platform/exclusive";

/**
 * Reply suggestions in the picker. On by default: they are computed on the
 * device from the library's own records, and nothing leaves it.
 */
export const SuggestSettings = z.object({
  enabled: z.boolean().default(true),
});
export type SuggestSettings = z.infer<typeof SuggestSettings>;

export const SUGGEST_KEY = "gonnakeepthis:suggest";
/** Ranks of picked items only (see packages/library/src/suggest/stats.ts). */
export const SUGGEST_STATS_KEY = "gonnakeepthis:suggest-stats";

type Area = Pick<KeyValueStore, "get" | "set" | "remove"> & Partial<Pick<KeyValueStore, "update">>;
const area = (): Area => platform().storage;

export async function loadSuggestSettings(storage: Area = area()): Promise<SuggestSettings> {
  const parsed = SuggestSettings.safeParse((await storage.get(SUGGEST_KEY))[SUGGEST_KEY] ?? {});
  return parsed.success ? parsed.data : SuggestSettings.parse({});
}

export async function saveSuggestSettings(settings: SuggestSettings, storage: Area = area()): Promise<void> {
  await storage.set({ [SUGGEST_KEY]: SuggestSettings.parse(settings) });
}

export async function loadSuggestStats(storage: Area = area()): Promise<SuggestStats> {
  const parsed = SuggestStats.safeParse((await storage.get(SUGGEST_STATS_KEY))[SUGGEST_STATS_KEY] ?? {});
  return parsed.success ? parsed.data : emptyStats();
}

export async function saveSuggestStats(stats: SuggestStats, storage: Area = area()): Promise<void> {
  await storage.set({ [SUGGEST_STATS_KEY]: stats });
}

/** Counts one pick on the tally as stored at that moment: two pickers can send at once. */
export async function notePick(suggestedRank: Parameters<typeof addPick>[1], plainRank: Parameters<typeof addPick>[2], storage: Area = area()): Promise<void> {
  await updateIn(storage, SUGGEST_STATS_KEY, (got) => {
    const parsed = SuggestStats.safeParse(got[SUGGEST_STATS_KEY] ?? {});
    return { [SUGGEST_STATS_KEY]: addPick(parsed.success ? parsed.data : emptyStats(), suggestedRank, plainRank) };
  });
}

export async function resetSuggestStats(storage: Area = area()): Promise<void> {
  await storage.remove(SUGGEST_STATS_KEY);
}
