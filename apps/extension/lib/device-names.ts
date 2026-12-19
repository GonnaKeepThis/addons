import { platform } from "./platform";
import type { ObjectStore } from "@gonnakeepthis/core";
import { deviceName, readDeviceNames, readDeviceRecords } from "@gonnakeepthis/sync";

/** The library's device names as of the last sync, for "deleted on <device>" without opening the bucket. */
export const DEVICE_NAMES_KEY = "gonnakeepthis:device-names";

export async function cacheDeviceNames(store: ObjectStore, prefix: string): Promise<Record<string, string>> {
  const records = await readDeviceRecords(store, prefix);
  const names = (await readDeviceNames(store, prefix).catch(() => undefined))?.names ?? new Map();
  const out: Record<string, string> = {};
  for (const r of records) out[r.id] = deviceName(r, names);
  for (const [id, n] of names) out[id] ??= n.name;
  await platform().storage.set({ [DEVICE_NAMES_KEY]: out });
  return out;
}

export async function cachedDeviceNames(): Promise<Record<string, string>> {
  return ((await browser.storage.local.get(DEVICE_NAMES_KEY))[DEVICE_NAMES_KEY] as Record<string, string> | undefined) ?? {};
}
