/**
 * Deletes another device made that sync held back here (many at once can be
 * a slip, a bug or a lost device). The library shows a banner while any are
 * held; the choice applies on the next sync, on every device.
 */
import { platform, updateValue } from "./platform";
export const HELD_KEY = "gonnakeepthis:held-deletes";
/** The user's answer to held deletes, used by the next sync only. */
export const MASS_DELETE_KEY = "gonnakeepthis:mass-delete-choice";

/** Applies the choice on every device: "restore" puts them back everywhere, "apply" deletes them here too (kept 30 days in Recently removed). */
export async function chooseHeld(choice: "restore" | "apply"): Promise<void> {
  await platform().storage.set({ [MASS_DELETE_KEY]: choice });
  await browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" });
}

export interface HeldDeletes {
  ids: string[];
  /** The device that deleted them (roster id) and its name, when known. */
  by?: string;
  byName?: string;
  /** When sync first held them. */
  at: string;
}

export async function loadHeld(): Promise<HeldDeletes | undefined> {
  const v = (await browser.storage.local.get(HELD_KEY))[HELD_KEY] as HeldDeletes | undefined;
  return v && Array.isArray(v.ids) && v.ids.length ? v : undefined;
}

/** After a sync: what is held now (keeps the first "at" while the same deletes stay held). */
export async function noteHeld(ids: readonly string[], by: { id?: string | undefined; name?: string | undefined }, now = new Date()): Promise<void> {
  if (!ids.length) {
    await platform().storage.remove(HELD_KEY);
    return;
  }
  await updateValue(HELD_KEY, (stored): HeldDeletes => {
    const before = stored as HeldDeletes | undefined;
    return {
      ids: [...ids],
      ...(by.id ? { by: by.id } : {}),
      ...(by.name ? { byName: by.name } : {}),
      at: (before && Array.isArray(before.ids) && before.ids.length && before.at) || now.toISOString(),
    };
  });
}
