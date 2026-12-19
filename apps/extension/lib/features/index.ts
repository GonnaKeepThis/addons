import { extras } from "#gk-extras";
import { aiFeature } from "./ai";
import { diaryFeature } from "./diary";
import { buttonsFeature } from "./buttons";
import type { AnyFeature, FeatureCommand } from "./define";
import { folderFeature } from "./folder";
import { lookFeature } from "./look";
import { pickerFeature } from "./picker";
import { savingFeature } from "./saving";
import { sitesFeature } from "./sites";
import { syncFeature } from "./sync";
import type { StoredSetting } from "./stored";

export * from "./define";
export { aiFeature, aiLeaves, aiNames, aiSyncRows, type AiHere, taggingKey } from "./ai";
export { buttonsFeature, type ButtonsHere } from "./buttons";
export { diaryFeature, type DiaryHere } from "./diary";
export { folderFeature, type FolderHere, folderWhere } from "./folder";
export { lookFeature, lookLine, type LookHere } from "./look";
export { pickerFeature, type PickerHere } from "./picker";
export { savingFeature, type SavingHere } from "./saving";
export { setSite, sitesFeature, type SitesHere } from "./sites";
export { syncFeature, type SyncHere } from "./sync";

/**
 * The built-in features that declare themselves (lib/features/define.ts). Ported so
 * far: Sync, AI, Folder, Buttons, Sites, Picker, Keeping (saving), Look, Usage diary. The rest still keep their facts by hand.
 */
const BUILT_IN: readonly AnyFeature[] = [
  syncFeature,
  aiFeature,
  folderFeature,
  buttonsFeature,
  sitesFeature,
  pickerFeature,
  savingFeature,
  lookFeature,
  diaryFeature,
];

let all: readonly AnyFeature[] | undefined;
/**
 * The whole registry: the built-in features, then a build's extras' (lib/extras).
 * Read on first use, never while modules load: the extras module may still be
 * loading then (it imports modules that import this one).
 */
export const allFeatures = (): readonly AnyFeature[] => (all ??= [...BUILT_IN, ...(extras.features?.list ?? [])]);

/** Each feature's stored settings that travel, by stored key (lib/settings-sync.ts lists them in its order). */
export function featureStoredSettings(env: { builtinAi: boolean }): Map<string, StoredSetting> {
  const out = new Map<string, StoredSetting>();
  for (const f of allFeatures()) for (const s of f.stores) if ("stored" in s) out.set(s.key, s.stored(env));
  return out;
}

/** One feature's command-bar entry by its id. */
export function featureCommand(id: string): FeatureCommand {
  for (const f of allFeatures()) for (const c of f.commands) if (c.id === id) return c;
  throw new Error(`No feature has the command ${id}`);
}

/** The features' entries for a command bar, in registry order. */
export const featureCommands = (group?: FeatureCommand["group"]): FeatureCommand[] => allFeatures().flatMap((f) => f.commands.filter((c) => !group || c.group === group));
