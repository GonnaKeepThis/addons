import { type ObjectStore, same } from "@gonnakeepthis/core";
import {
  isSecretSetting,
  legacyEntries,
  type SettingEntries,
  type SettingEntry,
  type SettingsSyncPlan,
  stampChanges,
  syncSettings,
} from "@gonnakeepthis/sync";
import { extras } from "#gk-extras";
import { FIRST_STEPS_HIDDEN_KEY } from "./first-steps";
import { HINTS_KEY } from "./hints";
import { AI_SETTINGS_KEY } from "./ai-settings";
import { featureStoredSettings } from "./features";
import { listSetting, obj, strings, type StoredSetting, type Values } from "./features/stored";
import { OVERLAY_KEY } from "./overlay-settings";
import { SCOPE_KEY } from "./picker/scopes";
import { type KeyValueStore } from "./platform";
import { updateIn } from "./platform/exclusive";
import { SAVING_KEY } from "./saving-settings";
import { SITES_KEY } from "./sites";
import { SUGGEST_KEY } from "./suggest-settings";

/**
 * Settings that follow you between browsers (packages/sync settings.ts does
 * the merging). This file maps this browser's stored settings to setting ids
 * and back. The stored keys stay the source of truth for the rest of the
 * extension: nothing else has to know settings sync exists.
 *
 * Four kinds:
 * - everywhere: plain ids ("saving.store", "overlay.hidden.bluesky");
 * - scoped: "<id>@<browser family>/<computer kind>", shortcuts only;
 * - secret: "secret.*", only ever written to an end-to-end encrypted library.
 *   A key connected here stays on this browser unless the user said "on all
 *   my browsers" (share()); a key shared elsewhere arrives here unless this
 *   browser holds its own (which counts as "only here");
 * - this browser only: never projected (sync itself, folder copy, diary,
 *   permissions, usage tallies, internal state).
 *
 * Defaults never travel: an id is projected only when its value differs
 * from the default, and only changes get a stamp.
 */

import { SETTINGS_SYNC_KEY } from "./settings-sync-key";
export { SETTINGS_SYNC_KEY };

export interface Area {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove?(keys: string | string[]): Promise<void>;
  /** KeyValueStore.update; a store without it is read and written in turn on this page only. */
  update?: KeyValueStore["update"];
}

export { isLocalAddress, type StoredSetting, type Values } from "./features/stored";

/** Every stored setting that can travel. Ported features declare theirs (lib/features); the rest are listed here. */
export function storedSettings(env: { builtinAi: boolean }): StoredSetting[] {
  const features = featureStoredSettings(env);
  const feature = (key: string) => {
    const s = features.get(key);
    if (!s) throw new Error(`No feature declares ${key}`);
    return s;
  };
  return [
    feature(SAVING_KEY),
    feature(OVERLAY_KEY),
    feature(SITES_KEY),
    feature(SUGGEST_KEY),
    feature(AI_SETTINGS_KEY),
    // The extras' AI choices, declared by their features.
    ...(extras.ai?.choiceKeys ?? []).map(feature),
    feature(SCOPE_KEY),
    listSetting(HINTS_KEY, "hints."),
    {
      key: FIRST_STEPS_HIDDEN_KEY,
      project: (raw) => ({ values: raw === true ? { "firstSteps.hidden": true } : {} }),
      owns: (id) => id === "firstSteps.hidden",
      apply: (_raw, changes) => changes["firstSteps.hidden"] === true,
    },
  ];
}

/** Shortcuts: per browser family and kind of computer, since keys differ. */
export interface ShortcutsApi {
  getAll(): Promise<Array<{ name?: string; shortcut?: string }>>;
  /** Firefox only. Chrome lets only the user change shortcuts. */
  update?(detail: { name: string; shortcut: string }): Promise<void>;
  reset?(name: string): Promise<void>;
}

export interface Place {
  family: "firefox" | "chromium";
  computer: "mac" | "other";
}

export const scopeOf = (p: Place) => `${p.family}/${p.computer}`;
const SHORTCUT = "shortcut.";

export function shortcutId(name: string, place: Place) {
  return `${SHORTCUT}${name}@${scopeOf(place)}`;
}

/** Shortcuts the user changed from what the extension suggests, as setting ids. "" = removed on purpose. */
export function projectShortcuts(current: Array<{ name?: string; shortcut?: string }>, suggested: Record<string, string>, place: Place): Values {
  const out: Values = {};
  for (const c of current) {
    if (!c.name || c.name === "_execute_action" || c.name === "_execute_browser_action") continue;
    const now = c.shortcut ?? "";
    if (now !== (suggested[c.name] ?? "")) out[shortcutId(c.name, place)] = now;
  }
  return out;
}

/** What the manifest suggests for each command on this kind of computer. */
export function suggestedShortcuts(manifest: { commands?: Record<string, { suggested_key?: Record<string, string> }> }, computer: Place["computer"], os: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, c] of Object.entries(manifest.commands ?? {})) {
    const k = c.suggested_key ?? {};
    const v = (computer === "mac" ? k.mac : k[os]) ?? k.default;
    if (v) out[name] = v;
  }
  return out;
}

export interface LocalSyncState {
  /** Everything this browser knows, its own changes and what it applied. */
  entries: Record<string, SettingEntry>;
  /** The settings as last read, to see what the user changed since. */
  snapshot: Values;
  /** Ids that stay on this browser: chosen "only here", or keys connected here without "on all my browsers". */
  onlyHere: string[];
  /** Keys the user said "on all my browsers" for. */
  shared: string[];
  /** Ids both sides customized before settings sync, waiting for the user to pick. */
  conflicts: Array<{ id: string; here: unknown; there: unknown }>;
}

export async function loadState(area: Area): Promise<LocalSyncState | undefined> {
  const raw = (await area.get(SETTINGS_SYNC_KEY))[SETTINGS_SYNC_KEY] as Partial<LocalSyncState> | undefined;
  if (!raw || typeof raw !== "object") return undefined;
  return {
    entries: obj(raw.entries) as Record<string, SettingEntry>,
    snapshot: obj(raw.snapshot),
    onlyHere: strings(raw.onlyHere),
    shared: strings(raw.shared),
    conflicts: Array.isArray(raw.conflicts) ? raw.conflicts : [],
  };
}

// Whole-state writes, kept in turn by serial(): every writer of this state runs in the worker, and must stay there.
const saveState = (area: Area, s: LocalSyncState) => area.set({ [SETTINGS_SYNC_KEY]: s });

export interface SettingsEnv {
  area: Area;
  settings: StoredSetting[];
  shortcuts?: { api: ShortcutsApi; suggested: Record<string, string>; place: Place };
  /** "Firefox on Mac", for "changed on ..." lines. */
  by: string;
  now?: () => number;
}

/** Brings older stored shapes up to date before they are read as setting ids. */
export async function prepareStored(area: Area, settings: readonly StoredSetting[]): Promise<void> {
  for (const s of settings) await s.prepare?.(area);
}

/** This browser's settings as setting ids, plus the ids that must not travel from here right now. */
export async function readValues(env: SettingsEnv): Promise<{ values: Values; skip: Set<string> }> {
  await prepareStored(env.area, env.settings);
  const stored = await env.area.get(env.settings.map((s) => s.key));
  const values: Values = {};
  const skip = new Set<string>();
  for (const s of env.settings) {
    const p = s.project(stored[s.key]);
    Object.assign(values, p.values);
    for (const id of p.skip ?? []) skip.add(id);
  }
  if (env.shortcuts) Object.assign(values, projectShortcuts(await env.shortcuts.api.getAll(), env.shortcuts.suggested, env.shortcuts.place));
  return { values, skip };
}

let queue: Promise<unknown> = Promise.resolve();
/** One settings step at a time: watching, syncing and applying must not interleave. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Notes what the user changed since the last look and stamps it. The first
 * time, everything already customized is kept as "from before settings sync"
 * (any real change beats it), and keys stay on this browser.
 */
/** Setting ids (or id prefixes ending in ".") whose next change stays on this device: a quick in-the-moment switch, like the Keep-buttons shortcut. */
const quiet = new Map<string, number>();

/** Call before writing: the next change to these ids, within a minute, is kept here and not sent to other devices. */
export function changeQuietly(ids: readonly string[], now = Date.now()): void {
  for (const id of ids) quiet.set(id, now + 60_000);
}

function takeQuiet(id: string, now: number): boolean {
  for (const [q, until] of quiet) {
    if (until < now) quiet.delete(q);
    else if (q === id || (q.endsWith(".") && id.startsWith(q))) return true;
  }
  return false;
}

export function noteSettingChanges(env: SettingsEnv): Promise<LocalSyncState> {
  return serial(async () => {
    const { values, skip } = await readValues(env);
    const state = await loadState(env.area);
    if (!state) {
      const keys = Object.keys(values).filter(isSecretSetting);
      const seeded: LocalSyncState = {
        entries: Object.fromEntries(legacyEntries(Object.fromEntries(Object.entries(values).filter(([id]) => !isSecretSetting(id))), env.by)),
        snapshot: values,
        onlyHere: keys,
        shared: [],
        conflicts: [],
      };
      await saveState(env.area, seeded);
      return seeded;
    }
    const onlyHere = new Set(state.onlyHere);
    const before: Values = {};
    const after: Values = {};
    const now = env.now?.() ?? Date.now();
    const quieted = new Set<string>();
    for (const id of new Set([...Object.keys(state.snapshot), ...Object.keys(values)])) {
      if (skip.has(id) || same(state.snapshot[id], values[id])) continue;
      if (takeQuiet(id, now)) {
        quieted.add(id);
        continue;
      }
      // A key connected here without "on all my browsers" stays here. One that arrived from
      // another browser is shared already: replacing or removing it here does so everywhere.
      if (isSecretSetting(id) && !state.shared.includes(id) && !(id in state.entries) && values[id] !== undefined) onlyHere.add(id);
      if (onlyHere.has(id)) continue;
      before[id] = state.snapshot[id];
      after[id] = values[id];
    }
    for (const q of [...quiet.keys()]) if ([...quieted].some((id) => id === q || (q.endsWith(".") && id.startsWith(q)))) quiet.delete(q);
    const entries = stampChanges(new Map(Object.entries(state.entries)), before, after, { now, by: env.by });
    const next: LocalSyncState = { ...state, entries: Object.fromEntries(entries), snapshot: values, onlyHere: [...onlyHere] };
    if (!same(next, state)) await saveState(env.area, next);
    return next;
  });
}

/** Applies arrived entries to the stored settings and shortcuts. Returns the ids that could not be applied here. */
async function applyEntries(env: SettingsEnv, apply: Map<string, SettingEntry>): Promise<string[]> {
  const notHere: string[] = [];
  const byKey = new Map<StoredSetting, Values>();
  for (const [id, e] of apply) {
    const value = e.gone ? undefined : e.v;
    if (id.startsWith(SHORTCUT)) {
      const s = env.shortcuts;
      const name = id.slice(SHORTCUT.length).split("@")[0]!;
      if (!s?.api.update || !s.api.reset) {
        notHere.push(id); // Chrome: shown as a suggestion, the user sets it
        continue;
      }
      try {
        if (value === undefined) await s.api.reset(name);
        else await s.api.update({ name, shortcut: String(value) });
      } catch {
        notHere.push(id);
      }
      continue;
    }
    const s = env.settings.find((x) => x.owns(id));
    if (!s) {
      notHere.push(id);
      continue;
    }
    byKey.set(s, { ...byKey.get(s), [id]: value });
  }
  if (byKey.size) {
    await prepareStored(env.area, [...byKey.keys()]);
    // Merged into what is stored at that moment: a page may be changing the same setting.
    await updateIn(env.area, [...byKey.keys()].map((s) => s.key), (stored) => {
      const writes: Record<string, unknown> = {};
      for (const [s, changes] of byKey) {
        const next = s.apply(writes[s.key] ?? stored[s.key], changes);
        if (next === undefined) notHere.push(...Object.keys(changes));
        else Object.assign(writes, { [s.key]: next }, s.alongside?.(next));
      }
      return Object.keys(writes).length ? writes : undefined;
    });
  }
  return notHere;
}

export interface SettingsSyncResult {
  applied: string[];
  notHere: string[];
  conflicts: LocalSyncState["conflicts"];
  pushed: boolean;
}

/** One settings sync against the personal library's store. */
export async function runSettingsSync(env: SettingsEnv & { store: ObjectStore; prefix: string; encrypted: boolean }): Promise<SettingsSyncResult> {
  await noteSettingChanges(env);
  return serial(async () => {
    let state = (await loadState(env.area))!;
    const takesPart = (id: string) => {
      if (state.onlyHere.includes(id)) return false;
      if (id.startsWith(SHORTCUT)) return !!env.shortcuts && id.endsWith(`@${scopeOf(env.shortcuts.place)}`);
      if (id.includes("@")) return false;
      return env.settings.some((s) => s.owns(id));
    };
    let result: SettingsSyncPlan | undefined;
    let notHere: string[] = [];
    await syncSettings({
      store: env.store,
      prefix: env.prefix,
      encrypted: env.encrypted,
      takesPart,
      loadLocal: async () => new Map(Object.entries(state.entries)),
      commit: async (plan) => {
        result = plan;
        notHere = await applyEntries(env, plan.apply);
        // What is now stored is what the user has; only later changes get stamped.
        const { values } = await readValues(env);
        state = { ...state, entries: Object.fromEntries(plan.local), snapshot: values, conflicts: plan.legacyConflicts };
        await saveState(env.area, state);
      },
    });
    return {
      applied: [...result!.apply.keys()].filter((id) => !notHere.includes(id)),
      notHere,
      conflicts: result!.legacyConflicts,
      pushed: !!result!.remote,
    };
  });
}

/** "On all my browsers" for a key, or "only on this browser" for any setting; and back. */
export function setOnlyHere(area: Area, id: string, onlyHere: boolean): Promise<void> {
  return serial(async () => {
    const state = await loadState(area);
    if (!state) return;
    const set = new Set(state.onlyHere);
    const shared = new Set(state.shared);
    if (onlyHere) {
      set.add(id);
      shared.delete(id);
    } else {
      set.delete(id);
      if (isSecretSetting(id)) shared.add(id);
      // Sharing what this browser has: stamp it as a change so it reaches the others
      // (replacing theirs). Sharing nothing just lets theirs arrive.
      if (state.snapshot[id] !== undefined) {
        const entries = stampChanges(new Map(Object.entries(state.entries)), { [id]: undefined }, { [id]: state.snapshot[id] }, { now: Date.now() });
        state.entries = Object.fromEntries(entries);
      }
    }
    await saveState(area, { ...state, onlyHere: [...set], shared: [...shared] });
  });
}
