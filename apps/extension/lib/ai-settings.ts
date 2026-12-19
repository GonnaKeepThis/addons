import { type AiSettings, estimateCostUsd, legacyPictureRecord, parseAiSettings, toStoredAi } from "@gonnakeepthis/ai";
import type { TokenUsage } from "@gonnakeepthis/core";
import { extraAi } from "./extra-ai";
import { type KeyValueStore, platform, updateValue } from "./platform";
import { updateIn } from "./platform/exclusive";

/** The one AI record: settings and every key. Keys travel only as settings sync allows (lib/settings-sync.ts). */
export const AI_SETTINGS_KEY = "aiSettings";
/**
 * Where the picture keys lived before one store (until Dec 2026). Still
 * written as a copy beside the record, for a build from before one store on
 * the same browser; read only to move an old browser over.
 */
export const LEGACY_PICTURE_KEY = "aiEditSettings";
const USAGE_KEY = "aiUsage";

interface Area {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  update?: KeyValueStore["update"];
}

/** The record's own keys: the record, and the old picture record. */
const RECORD_KEYS = [AI_SETTINGS_KEY, LEGACY_PICTURE_KEY];

/**
 * Every stored key the AI settings are read from: the record, the old
 * picture record, and the keys of the extras' connection (lib/extra-ai.ts).
 * Read when asked: the extras may not be loaded while this module loads.
 */
export const aiKeys = (): string[] => [...new Set([...RECORD_KEYS, ...(extraAi()?.keys ?? [])])];

/** The keys a page watches to see the AI settings change. */
export const aiWatch = aiKeys;

/**
 * The AI settings in stored values that hold both records (or only the new
 * one), as they work here: the extras' connection laid over the record where
 * it was chosen (lib/extras/types.ts ExtraAi.lay). The record itself never
 * names it; a record that names a connection this build doesn't know is
 * read as off.
 */
export const readAi = (got: Record<string, unknown>): AiSettings => {
  const s = parseAiSettings(got[AI_SETTINGS_KEY], got[LEGACY_PICTURE_KEY]);
  const x = extraAi();
  return x ? x.lay(s, got) : s;
};

/** What to store for these settings: the record, and the copy older builds read. */
export const storedAi = (s: AiSettings): Record<string, unknown> => ({ [AI_SETTINGS_KEY]: toStoredAi(s), [LEGACY_PICTURE_KEY]: legacyPictureRecord(s) });

const isRecord = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Moves a browser from two records to one, keeping every key. Runs before
 * anything reads the record as setting ids (settings sync, device removal),
 * so a key is never seen as removed. Again after an older build rewrote the
 * record without `keys`: that build kept the old places current.
 */
export async function migrateAiStore(area: Area): Promise<boolean> {
  let moved = false;
  // Read and rewritten in one step: a page may be saving a key while the worker starts.
  const x = extraAi();
  await updateIn(area, x ? aiKeys() : RECORD_KEYS, (got) => {
    const ai = got[AI_SETTINGS_KEY];
    // The extras' own move first: a record from before their choice had keys of its own.
    const theirs = x?.migrate?.(got);
    if (theirs) {
      moved = true;
      return theirs;
    }
    if (isRecord(ai) && isRecord((ai as { keys?: unknown }).keys)) return undefined;
    if (ai === undefined && got[LEGACY_PICTURE_KEY] === undefined) return undefined;
    moved = true;
    return storedAi(readAi(got));
  });
  return moved;
}

/** This browser's AI settings. */
export async function loadAiSettings(): Promise<AiSettings> {
  return readAi(await platform().storage.get(aiKeys()));
}

/**
 * Changes the AI settings from what is stored now, with no other write in
 * between (this page's, another page's or the worker's). Every write goes
 * through here: a page holding an older copy must not put back a key that
 * was changed elsewhere since.
 */
export async function updateAiSettings(change: (current: AiSettings) => AiSettings): Promise<AiSettings> {
  let next!: AiSettings;
  await platform().storage.update(aiKeys(), (got) => {
    const before = readAi(got);
    next = change(before);
    return { ...storedAi(next), ...extraAi()?.writes(before, next, got) };
  });
  return next;
}

/** Saves the tagging setup from a form: its own fields and its own key, never the keys of other providers. */
export function saveTagging(form: AiSettings): Promise<AiSettings> {
  return updateAiSettings((cur) => ({
    ...form,
    keys: { ...cur.keys, anthropic: form.keys.anthropic, openai: form.keys.openai },
    pictures: cur.pictures,
    // The reading list is changed by its own switches, one source at a time.
    reads: cur.reads,
  }));
}

/** Switches one source of the reading list on or off, leaving everything else as stored. */
export function setReads(source: string, on: boolean): Promise<AiSettings> {
  return updateAiSettings((cur) => {
    const next = new Set(cur.reads);
    if (on) next.add(source);
    else next.delete(source);
    return { ...cur, reads: [...next].sort() };
  });
}

/** Sets one key, leaving everything else as stored. */
export function setAiKey(id: keyof AiSettings["keys"], value: string, also: (s: AiSettings) => AiSettings = (s) => s): Promise<AiSettings> {
  return updateAiSettings((cur) => also({ ...cur, keys: { ...cur.keys, [id]: value } }));
}

export interface UsageTally {
  items: number;
  inputTokens: number;
  outputTokens: number;
  /** Only for models with a known price. */
  costUsd: number;
  since: string;
}

export async function loadUsage(): Promise<UsageTally> {
  const stored = (await platform().storage.get(USAGE_KEY))[USAGE_KEY] as UsageTally | undefined;
  return stored ?? { items: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, since: new Date().toISOString() };
}

export async function addUsage(usage: TokenUsage, model: string): Promise<void> {
  await updateValue(USAGE_KEY, (stored): UsageTally => {
    const current = (stored as UsageTally | undefined) ?? { items: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, since: new Date().toISOString() };
    return {
      ...current,
      items: current.items + 1,
      inputTokens: current.inputTokens + usage.inputTokens,
      outputTokens: current.outputTokens + usage.outputTokens,
      costUsd: current.costUsd + (estimateCostUsd(model, usage) ?? 0),
    };
  });
}

export async function resetUsage(): Promise<void> {
  await platform().storage.remove(USAGE_KEY);
}

export { openRouterKeyOf } from "@gonnakeepthis/ai";
