import { isSecretSetting } from "@gonnakeepthis/sync";
import { z } from "zod";
import { platform } from "./platform";
import { loadSettings, type RemoteSettings } from "./remote-settings";
import { loadState, SETTINGS_SYNC_KEY } from "./settings-sync";

/**
 * Where a setting or key lives: on all my devices, or only this one. The
 * settings page asks; the worker does it (background.ts), so it queues
 * behind the settings watch.
 */
export const SETTING_SCOPE_MESSAGE = "gonnakeepthis/setting-scope";
export const SettingScopeSchema = z.object({ type: z.literal(SETTING_SCOPE_MESSAGE), ids: z.array(z.string()).min(1), here: z.boolean() });

/** The answer to "this key on all my devices?", remembered for the next key. */
export const KEYS_DEFAULT_KEY = "gonnakeepthis:keys-default";

export type KeyTravel =
  /** Settings sync is off (or sync is): keys stay here. `syncOn` says which step is missing. */
  | { kind: "off"; syncOn?: boolean }
  /** Sync works but the library is not end-to-end encrypted: keys never travel. */
  | { kind: "not-encrypted" }
  | { kind: "on"; onlyHere: Set<string>; shared: Set<string>; preference?: "all" | "here" };


export async function keyTravel(settings?: RemoteSettings): Promise<KeyTravel> {
  const s = settings ?? (await loadSettings());
  if (!s.enabled || !s.settingsSync) return { kind: "off", syncOn: s.enabled };
  if (!s.encrypt || !s.masterKey) return { kind: "not-encrypted" };
  const state = await loadState(platform().storage);
  const pref = (await platform().storage.get(KEYS_DEFAULT_KEY))[KEYS_DEFAULT_KEY];
  return {
    kind: "on",
    onlyHere: new Set(state?.onlyHere ?? []),
    // Shared by a yes here, or arrived from another device (then it is shared already).
    shared: new Set([...(state?.shared ?? []), ...Object.keys(state?.entries ?? {}).filter(isSecretSetting)]),
    ...(pref === "all" || pref === "here" ? { preference: pref } : {}),
  };
}

/** Is this key on all my devices (shared, or arrived from another) rather than only here? */
export const travels = (t: KeyTravel, id: string) => t.kind === "on" && !t.onlyHere.has(id) && (!isSecretSetting(id) || t.shared.has(id));

export async function setScope(ids: string[], here: boolean): Promise<void> {
  await platform().messages.send({ type: SETTING_SCOPE_MESSAGE, ids, here });
}

/** After connecting a key: "on all my devices" or "only this device", remembered as the answer for the next one. */
export async function placeNewKey(id: string, where: "all" | "here"): Promise<void> {
  await platform().storage.set({ [KEYS_DEFAULT_KEY]: where });
  // A new key starts as only-here; sharing it is the explicit yes.
  if (where === "all") await setScope([id], false);
}

export { SETTINGS_SYNC_KEY };
