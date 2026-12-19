import { platform } from "./platform";
import { logFailure } from "./problem";
import type { ObjectStore } from "@gonnakeepthis/core";
import {
  type DeviceRecord,
  DeviceStore,
  EncryptedObjectStore,
  inferDeviceName,
  isSecretSetting,
  libraryIdOf,
  openLibrary,
  type OpenedLibrary,
  readDeviceNames,
  readDeviceRecords,
  removeDevices,
  renameDevice,
  writeDeviceRecord,
} from "@gonnakeepthis/sync";
import { IndexedDbDeviceRows } from "@gonnakeepthis/sync/indexeddb";
import { buildPlainStore, isBucket, type RemoteSettings, prefixOf } from "./remote-settings";
import { type Area, loadState, prepareStored, SETTINGS_SYNC_KEY, type SettingsEnv, readValues } from "./settings-sync";

/**
 * This device in the synced library: its keys (encrypted libraries), the
 * roster, its own record in the bucket, and what happens when another
 * device removed it.
 */

let deviceStore: DeviceStore | undefined;
export const thisDevice = () => (deviceStore ??= new DeviceStore(new IndexedDbDeviceRows()));

/** Set when another device removed this one; the settings page shows it. */
export const REMOVED_KEY = "gonnakeepthis:device-removed";

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface OpenedRemote {
  /** The bucket as sync sees it: encrypted under the current library key when the library is. */
  store: ObjectStore;
  deviceId: string;
  opened?: OpenedLibrary;
  /** The device list could not be brought up to date; the library still syncs (read-only list). */
  problem?: unknown;
}

/**
 * The bucket for this device. In an encrypted library this reads the
 * roster first, joining it or starting it when needed (`passphrase`: typed
 * just now, in Setup), and throws DeviceRemovedError when this device was
 * removed.
 */
export interface Secrets {
  passphrase?: string;
  recoveryCode?: string;
  newPassphrase?: string;
  newRecoveryCode?: string;
  /** An external key just added here (packages/sync roster.ts): its own slot in the device list; its secret never leaves this browser. */
  newExternalKey?: { kind: `pk:${string}`; secret: Uint8Array };
}

export async function openRemote(settings: RemoteSettings, options: Secrets & { device?: DeviceStore } = {}): Promise<OpenedRemote> {
  const ds = options.device ?? thisDevice();
  const keys = await ds.keys();
  const plain = buildPlainStore(settings);
  if (!settings.encrypt) return { store: plain, deviceId: keys.id };
  if (!settings.masterKey) throw new Error("This library is encrypted. Enter its passphrase in the Control Center, Sync, under Change storage.");
  const masterKey = unb64(settings.masterKey);
  const libraryId = await libraryIdOf(masterKey);
  const seen = await ds.seen(libraryId);
  const opened = await openLibrary({
    plain,
    prefix: prefixOf(settings),
    libraryId,
    device: keys,
    masterKey,
    ...(options.passphrase ? { passphrase: options.passphrase } : {}),
    ...(options.recoveryCode ? { recoveryCode: options.recoveryCode } : {}),
    ...(options.newPassphrase ? { newPassphrase: options.newPassphrase } : {}),
    ...(options.newRecoveryCode ? { newRecoveryCode: options.newRecoveryCode } : {}),
    ...(options.newExternalKey ? { newExternalKey: options.newExternalKey } : {}),
    ...(seen ? { seen } : {}),
  });
  if (opened.seen) await ds.saveSeen(libraryId, opened.seen);
  return {
    store: new EncryptedObjectStore(plain, opened.keys),
    deviceId: keys.id,
    ...(opened.state ? { opened } : {}),
    ...(opened.problem ? { problem: opened.problem } : {}),
  };
}

/**
 * Brings the device list up to date with a secret typed or set just now
 * (Setup, a passphrase change, recovery, or the sync target's own step). Never fails the flow it is
 * part of: the next sync joins with the key this device already has, and a
 * missed anchor only means a new device must join from a listed one.
 */
export async function noteSecrets(settings: RemoteSettings, secrets: Secrets): Promise<void> {
  if (!settings.encrypt || !settings.masterKey || typeof indexedDB === "undefined") return;
  await openRemote(settings, secrets).catch((error) => logFailure("device list", error));
}

/** Which keys this device holds, by setting id, for the "replace what it held" list when it is removed. */
export async function heldSecrets(env: Pick<SettingsEnv, "area" | "settings">): Promise<DeviceRecord["holds"]> {
  const { values } = await readValues({ ...env, by: "" });
  const state = await loadState(env.area);
  const holds: DeviceRecord["holds"] = [];
  for (const [id, value] of Object.entries(values)) {
    if (!isSecretSetting(id) || typeof value !== "string" || !value) continue;
    // Only the end: enough to tell two keys apart, useless to anyone else.
    holds.push({ id, last4: value.slice(-4), scope: state?.onlyHere.includes(id) || !state ? "here" : "all" });
  }
  return holds.sort((a, b) => (a.id < b.id ? -1 : 1));
}

export interface Whereabouts {
  browser: string;
  os: string;
  version: string;
}

/** Writes this device's record after a sync: what it is, when it last synced, which keys it holds. */
export async function writeOwnRecord(input: {
  store: ObjectStore;
  prefix: string;
  deviceId: string;
  where: Whereabouts;
  holds: DeviceRecord["holds"];
  now?: Date;
}): Promise<DeviceRecord> {
  const now = (input.now ?? new Date()).toISOString();
  const records = await readDeviceRecords(input.store, input.prefix);
  const mine = records.find((r) => r.id === input.deviceId);
  const names = (await readDeviceNames(input.store, input.prefix).catch(() => undefined))?.names;
  const taken = records.filter((r) => r.id !== input.deviceId).map((r) => names?.get(r.id)?.name ?? r.inferredName);
  const record: DeviceRecord = {
    ...(mine ?? {}),
    format: "gonnakeepthis-device",
    id: input.deviceId,
    kind: "browser",
    browser: input.where.browser,
    os: input.where.os,
    version: input.where.version,
    // Keep the name once given, unless another device took it since.
    inferredName: mine && !taken.includes(mine.inferredName) ? mine.inferredName : inferDeviceName(input.where.browser, input.where.os, taken),
    firstSeen: mine?.firstSeen ?? now,
    lastSync: now,
    holds: input.holds,
    packs: mine?.packs ?? [],
  };
  // "Last synced" is for people, to the hour. Writing it after every sync
  // would wake the other devices (live push), whose own records would wake this one.
  const same = !!mine && JSON.stringify({ ...mine, lastSync: "" }) === JSON.stringify({ ...record, lastSync: "" });
  if (same && Date.parse(now) - Date.parse(mine.lastSync) < RECORD_FRESH_MS) return mine;
  await writeDeviceRecord(input.store, input.prefix, record);
  return record;
}

/** How stale "last synced" in a device's record may get before a sync that changed nothing else rewrites it. */
export const RECORD_FRESH_MS = 60 * 60_000;

/** This browser and computer, in the record's terms. */
export async function whereabouts(): Promise<Whereabouts> {
  const ua = navigator.userAgent;
  const browserId = /Firefox\//.test(ua) ? "firefox" : /Edg\//.test(ua) ? "edge" : /OPR\//.test(ua) ? "opera" : /Chrome\//.test(ua) ? "chrome" : "browser";
  const os = await browser.runtime
    .getPlatformInfo()
    .then((p) => p.os as string)
    .catch(() => "");
  return { browser: browserId, os, version: browser.runtime.getManifest().version };
}

/**
 * Another device removed this one. Best effort, and the settings page says
 * so: whoever has this device may have copied things already. Forgets the
 * library copy, the trash, sync's memory, the bucket's credentials and keys,
 * every key this device held, and this device's own key pairs.
 */
export async function forgetEverything(input: {
  area: Area;
  settings: SettingsEnv["settings"];
  clearLibrary: () => Promise<void>;
  clearOthers: () => Promise<void>;
  device?: DeviceStore;
  remoteKey: string;
  now?: Date;
}): Promise<void> {
  await prepareStored(input.area, input.settings);
  const stored = await input.area.get(input.settings.map((s) => s.key));
  const writes: Record<string, unknown> = {};
  for (const s of input.settings) {
    const ids = Object.keys(s.project(stored[s.key]).values).filter(isSecretSetting);
    if (!ids.length) continue;
    const next = s.apply(stored[s.key], Object.fromEntries(ids.map((id) => [id, undefined])));
    if (next !== undefined) Object.assign(writes, { [s.key]: next }, s.alongside?.(next));
  }
  writes[input.remoteKey] = { enabled: false };
  writes[REMOVED_KEY] = { at: (input.now ?? new Date()).toISOString() };
  await input.area.set(writes);
  // Settings sync's memory holds copies of the keys.
  await input.area.remove?.([SETTINGS_SYNC_KEY]);
  await input.clearLibrary();
  await input.clearOthers();
  await (input.device ?? thisDevice()).clear();
}

// ---------- the device list, for the settings page ----------

export interface DeviceRow {
  id: string;
  name: string;
  /** Named by a person (else inferred). */
  renamed: boolean;
  record?: DeviceRecord;
  current: boolean;
  removed: boolean;
}

/** Every device that synced this library: from the roster (encrypted) and the records, newest sync first; removed ones last. */
export async function listDevices(settings: RemoteSettings): Promise<{ rows: DeviceRow[]; me: string; problem?: unknown }> {
  const remote = await openRemote(settings);
  const prefix = prefixOf(settings);
  const records = await readDeviceRecords(remote.store, prefix);
  const names = (await readDeviceNames(remote.store, prefix).catch(() => undefined))?.names ?? new Map();
  const byId = new Map(records.map((r) => [r.id, r]));
  const ids = new Set([...byId.keys(), ...(remote.opened?.state ? [...remote.opened.state.devices.keys(), ...remote.opened.state.removed] : [])]);
  const rows: DeviceRow[] = [...ids].map((id) => {
    const record = byId.get(id);
    const given = names.get(id)?.name;
    return {
      id,
      name: given ?? record?.inferredName ?? "A device that hasn't synced since joining",
      renamed: !!given,
      ...(record ? { record } : {}),
      current: id === remote.deviceId,
      removed: !!remote.opened?.state?.removed.has(id),
    };
  });
  const rank = (r: DeviceRow) => (r.current ? 0 : r.removed ? 2 : 1);
  rows.sort((a, b) => rank(a) - rank(b) || (b.record?.lastSync ?? "").localeCompare(a.record?.lastSync ?? ""));
  return { rows, me: remote.deviceId, ...(remote.problem ? { problem: remote.problem } : {}) };
}

export async function renameDeviceTo(settings: RemoteSettings, id: string, name: string | null): Promise<void> {
  const remote = await openRemote(settings);
  await renameDevice(remote.store, prefixOf(settings), id, name, new Date().toISOString());
}

/** Where to make a new key for each kind of secret this app holds. */
export const KEY_HOMES: Record<string, { label: string; href?: string }> = {
  "secret.ai.anthropic": { label: "Anthropic key", href: "https://console.anthropic.com/settings/keys" },
  "secret.ai.openai": { label: "OpenAI-compatible key" },
  "secret.ai.gemini": { label: "Gemini key", href: "https://aistudio.google.com/apikey" },
  "secret.ai.fal": { label: "fal key", href: "https://fal.ai/dashboard/keys" },
};

export interface LockoutItem {
  id: string;
  label: string;
  href?: string;
  /** The old key's end, to tell when it was replaced here. */
  last4?: string;
  done: boolean;
}

/** What is left to do after removing a device: kept until every item is ticked or dismissed. */
export interface Lockout {
  deviceId: string;
  deviceName: string;
  at: string;
  items: LockoutItem[];
}

export const LOCKOUT_KEY = "gonnakeepthis:device-lockout";

/** The "then it's up to you" list for a device: its keys, and on a bucket its access key. */
export function lockoutItems(settings: RemoteSettings, record: DeviceRecord | undefined): LockoutItem[] {
  const items: LockoutItem[] = [];
  if (isBucket(settings)) {
    items.push({ id: "bucket", label: "Make a new access key for your bucket and paste it here", done: false });
  }
  for (const h of record?.holds ?? []) {
    const home = KEY_HOMES[h.id] ?? { label: h.id.replace(/^secret\./, "") };
    items.push({ id: h.id, label: home.label, ...(home.href ? { href: home.href } : {}), ...(h.last4 ? { last4: h.last4 } : {}), done: false });
  }
  return items;
}

/**
 * Removes a device: a new library key it never gets (encrypted libraries),
 * signed out where its sync target can (`signOut`), and the list of what it held saved for
 * the settings page.
 */
export async function removeDevice(settings: RemoteSettings, row: DeviceRow, signOut?: (deviceId: string) => Promise<unknown>): Promise<Lockout> {
  if (row.current) throw new Error("This is the device you're on. Turn sync off here instead.");
  const ds = thisDevice();
  const remote = await openRemote(settings, { device: ds });
  if (settings.encrypt) {
    // Without its own place in the list, this device can't give the others a new key; say so rather than half-remove.
    const opened = remote.opened;
    if (!opened?.state?.devices.has(remote.deviceId)) {
      throw new Error("This device couldn't update the device list just now, so it can't remove anyone yet. Your library still syncs. Try again after the next sync, or from another device.");
    }
    const after = await removeDevices({ plain: buildPlainStore(settings), prefix: prefixOf(settings), device: await ds.keys(), opened, remove: [row.id] });
    if (after.seen) await ds.saveSeen(opened.state.libraryId, after.seen);
  }
  if (signOut) await signOut(row.id).catch((error) => console.warn("GonnaKeepThis: signing the device out failed", error));
  const lockout: Lockout = { deviceId: row.id, deviceName: row.name, at: new Date().toISOString(), items: lockoutItems(settings, row.record) };
  await platform().storage.set({ [LOCKOUT_KEY]: lockout });
  return lockout;
}

/** Ticks the keys that were replaced here since (their end changed). */
export function tickReplaced(lockout: Lockout, holdsNow: DeviceRecord["holds"]): Lockout {
  const now = new Map(holdsNow.map((h) => [h.id, h.last4]));
  return { ...lockout, items: lockout.items.map((i) => (i.done || !i.last4 || !now.has(i.id) || now.get(i.id) === i.last4 ? i : { ...i, done: true })) };
}
