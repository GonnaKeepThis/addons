import { isParked } from "../parked";
import { emptyStats, SuggestStats } from "@gonnakeepthis/library";
import { TERMS } from "../../ui/copy";
import { PICKER_COMMAND } from "../picker/open";
import { SCOPE_KEY } from "../picker/scopes";
import type { Platform } from "../platform";
import { SUGGEST_KEY, SUGGEST_STATS_KEY, SuggestSettings } from "../suggest-settings";
import { type Capability, defineFeature, worstOf } from "./define";
import { fieldsSetting, obj, type StoredSetting } from "./stored";

/** What this device has for the picker: its shortcut, and reply suggestions. */
export interface PickerHere {
  /** The bound keys; "" when none (cleared, or another extension took them). */
  shortcut: string;
  /** Whether the browser's shortcut page can be opened from here. */
  canChangeShortcut: boolean;
  suggest: SuggestSettings;
  stats: SuggestStats;
}

/** Which library the picker opens on, per site: picker.scope.<host>. */
const scopeStored = (): StoredSetting => ({
  key: SCOPE_KEY,
  project: (raw) => ({ values: Object.fromEntries(Object.entries(obj(raw)).filter(([, v]) => typeof v === "string").map(([h, v]) => [`picker.scope.${h}`, v])) }),
  owns: (id) => id.startsWith("picker.scope."),
  apply(raw, changes) {
    const o = obj(raw);
    for (const [id, v] of Object.entries(changes)) {
      const host = id.slice("picker.scope.".length);
      if (typeof v === "string") o[host] = v;
      else delete o[host];
    }
    return o;
  },
});

const SUGGEST_LEAVES = { text: "the comment you are answering is read here and never sent." };

const ALL_CAPABILITIES: readonly Capability<PickerHere>[] = [
  {
    id: "shortcut",
    label: "Open it with a shortcut",
    readiness: (h) =>
      h.shortcut
        ? { state: "ready", line: h.shortcut }
        : { state: "needs-you", line: "No shortcut", missing: [{ kind: "shortcut", command: PICKER_COMMAND }], why: "set one, or right-click a text box and pick Open the picker" },
    leaves: () => SHORTCUT_LEAVES,
  },
  {
    id: "suggestions",
    label: "Suggestions for the reply",
    readiness: (h) => (h.suggest.enabled ? { state: "ready", line: "suggestions on" } : { state: "off", line: "" }),
    leaves: () => SUGGEST_LEAVES,
  },
];

/** Without reply suggestions while they are parked (lib/parked.ts). */
const PICKER_CAPABILITIES = ALL_CAPABILITIES.filter((c) => c.id !== "suggestions" || !isParked("suggestions"));
const SHORTCUT_LEAVES = { text: "everything. The picker searches your library on this device." };

const parseSuggest = (raw: unknown) => {
  const parsed = SuggestSettings.safeParse(raw ?? {});
  return parsed.success ? parsed.data : SuggestSettings.parse({});
};

export const pickerFeature = defineFeature<PickerHere>({
  id: "picker",
  title: TERMS.picker,
  icon: "keyboard",
  section: "picker",
  stores: [
    {
      key: SUGGEST_KEY,
      settings: [{ id: "suggest.enabled", sync: "all-devices" }],
      stored: () => fieldsSetting(SUGGEST_KEY, { "suggest.enabled": { path: ["enabled"], fallback: true } }),
    },
    { key: SCOPE_KEY, settings: [{ id: "picker.scope.*", sync: "all-devices" }], stored: scopeStored },
    // How suggestions did, measured on this device only.
    { key: SUGGEST_STATS_KEY, sync: "this-device" },
  ],
  async here(p: Platform) {
    const [got, commands] = await Promise.all([p.storage.get([SUGGEST_KEY, SUGGEST_STATS_KEY]), p.commands.all().catch(() => [])]);
    const stats = SuggestStats.safeParse(got[SUGGEST_STATS_KEY] ?? {});
    return {
      shortcut: commands.find((c) => c.name === PICKER_COMMAND)?.shortcut ?? "",
      canChangeShortcut: p.commands.canOpenSettings(),
      suggest: parseSuggest(got[SUGGEST_KEY]),
      stats: stats.success ? stats.data : emptyStats(),
    };
  },
  requires: () => [{ kind: "shortcut", command: PICKER_COMMAND }],
  capabilities: PICKER_CAPABILITIES,
  // The tile names the shortcut; suggestions are a detail of it.
  readiness: (h) => worstOf(PICKER_CAPABILITIES, h, { off: "Off", ready: (lines) => lines[0]! }),
  leaves: () => (isParked("suggestions") ? SHORTCUT_LEAVES : SUGGEST_LEAVES),
  syncRows: () => (isParked("suggestions") ? [] : [{ ids: ["suggest.enabled"], label: "Suggestions in the picker" }]),
  commands: [{ id: "picker", group: "Settings", icon: "chat", label: "Picker and its shortcut", keywords: isParked("suggestions") ? "keys shortcut" : "reply suggestions keys", run: (p) => p.pages.open("/options.html#picker") }],
  e2e: ["picker", "chat", "lists", "enter"],
});
