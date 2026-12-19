import { canonical, type ObjectStore, PreconditionFailedError } from "@gonnakeepthis/core";
import { z } from "zod";
import { normalizePrefix } from "./manifest";
import {
  addDevice,
  anchoredBy,
  createRoster,
  type DeviceInfo,
  type DeviceKeys,
  deviceInfo,
  newPassphraseKdf,
  newPrfKdf,
  newRecoveryKdf,
  unanchor,
  type AnchorKind,
  type SecretKdf,
  openKeys,
  reanchor,
  rotate,
  type Roster,
  linkHash,
  ROSTER_FORMAT,
  RosterError,
  type RosterState,
  secretKeys,
  verifyRoster,
} from "./roster";
import { manifestKey } from "./manifest";
import { settingsKey } from "./settings";
import { EncryptedObjectStore, type EpochKeys } from "./vault";

/**
 * Devices of an end-to-end encrypted library, on top of roster.ts.
 *
 * In the bucket, next to the manifest:
 * - `roster.json`, in the clear: public keys and sealed library keys only.
 *   It cannot be encrypted with the library key, since it is how a device
 *   gets that key. It shows how many devices there are and when they joined.
 * - `devices/<id>.json`, encrypted under the current epoch: what each device
 *   says about itself (kind, browser, computer, version, last sync) and the
 *   names of the keys it holds, so removing it can list what to replace.
 *   Only the device writes its own record.
 * - `device-names.json`, encrypted: names people gave devices, newest wins
 *   per device, so renaming works from any device.
 *
 * On the device: its key pair (non-extractable, in IndexedDB) and the
 * length and head of the longest roster it has seen, so an older roster
 * served again is refused.
 */

export const rosterKey = (prefix: string) => `${normalizePrefix(prefix)}roster.json`;
export const deviceRecordKey = (prefix: string, id: string) => `${normalizePrefix(prefix)}devices/${id}.json`;
export const deviceNamesKey = (prefix: string) => `${normalizePrefix(prefix)}device-names.json`;
/**
 * A note one browser may leave at the top of the library for the others
 * (moved.json); a build's extras write and read it, and say what it holds.
 * It is sealed again with the other control objects on every rotation
 * (resealControlObjects), so the others can still read it afterwards.
 */
export const libraryNoteKey = (prefix: string) => `${normalizePrefix(prefix)}moved.json`;

// ---------- the roster in the bucket ----------

export interface LoadedRoster {
  roster: Roster | undefined;
  etag: string | undefined;
}

export async function readRoster(plain: ObjectStore, prefix: string): Promise<LoadedRoster> {
  const object = await plain.get(rosterKey(prefix));
  if (!object) return { roster: undefined, etag: undefined };
  const roster = JSON.parse(await object.body.text()) as Roster;
  if (roster?.format !== ROSTER_FORMAT || !Array.isArray(roster.links)) throw new RosterError("roster.json is not a roster.");
  return { roster, etag: object.etag };
}

/** Appends only: the write fails when someone else wrote in between (re-read, re-verify, retry). */
export async function writeRoster(plain: ObjectStore, prefix: string, roster: Roster, loaded: LoadedRoster): Promise<LoadedRoster> {
  const options = loaded.roster ? (loaded.etag ? { ifMatch: loaded.etag } : {}) : { ifNoneMatch: "*" as const };
  // Not application/json: a CDN may compress JSON on the way and hand back a weak ETag.
  const { etag } = await plain.put(rosterKey(prefix), JSON.stringify(roster), { contentType: "application/octet-stream", ...options });
  return { roster, etag };
}

/** What a device remembers of the newest roster it accepted. */
export interface SeenRoster {
  length: number;
  head: string;
}

export class RosterRollbackError extends RosterError {
  constructor(seen: number, served: number) {
    super(`The bucket served an older device list (${served} entries, this device has seen ${seen}). Someone may be undoing a device removal.`);
    this.name = "RosterRollbackError";
  }
}

/** The roster must extend what this device saw: at least as long, and the same chain up to there. */
export async function checkSeen(roster: Roster, seen: SeenRoster | undefined): Promise<void> {
  if (!seen) return;
  if (roster.links.length < seen.length) throw new RosterRollbackError(seen.length, roster.links.length);
  if ((await linkHash(roster.links[seen.length - 1]!)) !== seen.head) throw new RosterError("The device list was rewritten: it no longer extends the one this device saw.");
}

// ---------- joining and opening keys ----------

export class DeviceRemovedError extends RosterError {
  constructor() {
    super("This device was removed from the library.");
    this.name = "DeviceRemovedError";
  }
}

/** The device is not in the roster and has nothing to join with: the passphrase is needed once. */
export class NeedsPassphraseError extends RosterError {
  constructor() {
    super("Enter the library's passphrase once to add this device.");
    this.name = "NeedsPassphraseError";
  }
}

/** An external key alone (roster.ts) opened nothing: its slot is gone, or it was never in. Its owner words it. */
export class ExternalKeyRefusedError extends RosterError {
  constructor() {
    super("This key can't open this library. Add it again from a device that's already in.");
    this.name = "ExternalKeyRefusedError";
  }
}

export interface OpenLibraryInput {
  /** The bucket under the prefix, unencrypted (the roster is read in the clear). */
  plain: ObjectStore;
  prefix: string;
  libraryId: string;
  device: DeviceKeys;
  /** Epoch 0's key (the vault's master key, raw), when this device has it. */
  masterKey?: Uint8Array;
  /** Typed just now: lets this device join a roster, start one, or anchor it. */
  passphrase?: string;
  /** Typed just now instead of the passphrase (forgotten passphrase). */
  recoveryCode?: string;
  /** Just set in keys.json by this device: the roster's passphrase slot moves to it. */
  newPassphrase?: string;
  /** Just made by this device: the roster's recovery slot moves to it. */
  newRecoveryCode?: string;
  /** An external key brought just now (roster.ts): its secret, which never leaves the browser, opens its slot. */
  externalKey?: { kind: `pk:${string}`; secret: Uint8Array };
  /** An external key just added on this device: it gets a slot of its own. */
  newExternalKey?: { kind: `pk:${string}`; secret: Uint8Array };
  seen?: SeenRoster | undefined;
  now?: Date;
  /** PBKDF2 iterations for a new passphrase anchor (tests use fewer). */
  iterations?: number;
}

export interface OpenedLibrary {
  keys: EpochKeys;
  /** Absent only when the device list could not be read or started (see `problem`). */
  roster?: Roster;
  state?: RosterState;
  seen?: SeenRoster | undefined;
  /** What this call added to the roster: "" when nothing. */
  wrote: "" | "genesis" | "joined" | "anchored";
  /**
   * Set when the device list could not be brought up to date (a write kept
   * being refused, or it does not check out). The keys are still what this
   * device can open without writing, so the library itself keeps syncing.
   */
  problem?: unknown;
}

/** Errors that must stop sync: they mean this device must not go on as it was. */
const stopsSync = (error: unknown) => error instanceof DeviceRemovedError || error instanceof RosterRollbackError || error instanceof NeedsPassphraseError;

/**
 * Reads the roster and gets this device's library keys, joining or starting
 * the roster when it can:
 * - no roster yet, master key at hand: starts it (anchored by the passphrase when typed);
 * - in the roster: opens its own slot;
 * - not in it: joins with the passphrase (checking the chain's anchor) or,
 *   at epoch 0 with the master key, by proving it holds that key;
 * - removed: DeviceRemovedError.
 *
 * A device-list problem never blocks the library: when writing keeps
 * failing, or the list does not check out, it opens read-only (the keys it
 * can reach without writing, at worst the master key) and says why in
 * `problem`. Removal, a rolled-back list and a missing passphrase still throw.
 */
export async function openLibrary(input: OpenLibraryInput): Promise<OpenedLibrary> {
  const me = await deviceInfo(input.device);
  let problem: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await openOnce(input, me.id, await readRoster(input.plain, input.prefix), false);
    } catch (error) {
      if (stopsSync(error)) throw error;
      problem = error;
      // Someone else wrote in between: re-read and go again. Anything else will not change on retry.
      if (!(error instanceof PreconditionFailedError)) break;
    }
  }
  try {
    return { ...(await openOnce(input, me.id, await readRoster(input.plain, input.prefix), true)), problem };
  } catch (error) {
    if (stopsSync(error)) throw error;
    if (!input.masterKey) throw problem;
    return { keys: { current: 0, keys: new Map([[0, input.masterKey]]) }, wrote: "", problem };
  }
}

/** `readOnly`: get the keys without writing anything (the fallback when writes keep failing). */
async function openOnce(input: OpenLibraryInput, myId: string, firstRead: LoadedRoster, readOnly: boolean): Promise<OpenedLibrary> {
  const { plain, prefix, device } = input;
  let loaded = firstRead;
  let roster = loaded.roster;
  let wrote: OpenedLibrary["wrote"] = "";

  if (!roster) {
    if (!input.masterKey) throw new NeedsPassphraseError();
    if (readOnly) return { keys: { current: 0, keys: new Map([[0, input.masterKey]]) }, wrote: "" };
    const anchors = [];
    if (input.passphrase) {
      const kdf = newPassphraseKdf(input.iterations);
      anchors.push({ kind: "pass" as const, kdf, keys: await secretKeys(input.passphrase, kdf) });
    }
    roster = await createRoster({ libraryId: input.libraryId, device, masterKey: input.masterKey, anchors, ...(input.now ? { now: input.now } : {}) });
    loaded = await writeRoster(plain, prefix, roster, loaded);
    wrote = "genesis";
  }

  await checkSeen(roster, input.seen);
  const epoch0 = input.masterKey;
  let state = await verifyRoster(roster, epoch0 ? { epochKey: (e) => (e === 0 ? epoch0 : undefined) } : {});
  if (state.libraryId !== input.libraryId) throw new RosterError("This device list belongs to another library.");
  if (state.removed.has(myId)) throw new DeviceRemovedError();

  let keys: Map<number, Uint8Array>;
  if (state.devices.has(myId)) {
    keys = await openKeys(roster, state, `dev:${myId}`, device.dh.privateKey);
  } else {
    // Joining: with a secret whose anchor the chain carries, else (epoch 0) with the key itself.
    const viaAnchor = async (kind: AnchorKind, value: string | Uint8Array | undefined) => {
      const at = state.anchors.get(kind);
      if (!value || !at) return undefined;
      const secret = await secretKeys(value, at.anchor.kdf);
      // A wrong secret, or a chain someone made up.
      if (!(await anchoredBy(roster!, state, kind, secret))) return undefined;
      return openKeys(roster!, state, kind, secret.dh.privateKey);
    };
    const found =
      (await viaAnchor("pass", input.passphrase)) ??
      (await viaAnchor("rec", input.recoveryCode)) ??
      (input.externalKey ? await viaAnchor(input.externalKey.kind, input.externalKey.secret) : undefined) ??
      // Started before rosters, or from keys.json: the genesis proof above tied the chain to this key.
      (state.epoch === 0 && epoch0 ? new Map([[0, epoch0]]) : undefined);
    if (!found) {
      if (input.externalKey && !input.passphrase && !input.recoveryCode) throw new ExternalKeyRefusedError();
      if (input.passphrase || input.recoveryCode) throw new RosterError("This passphrase does not match the library's device list.");
      throw new NeedsPassphraseError();
    }
    keys = found;
    // Self-checks the chain's self-adds now that the key is known.
    state = await verifyRoster(roster, { epochKey: (e) => keys.get(e) });
    if (readOnly) {
      if (epoch0 && !keys.has(0)) keys.set(0, epoch0);
      return { keys: { current: state.epoch, keys }, roster, state, seen: { length: state.length, head: state.head }, wrote };
    }
    const next = await addDevice({ roster, state, device: await deviceInfo(device), currentKey: keys.get(state.epoch)!, signer: device });
    loaded = await writeRoster(plain, prefix, next, loaded);
    roster = next;
    state = await verifyRoster(roster);
    wrote = "joined";
  }

  // A new passphrase or recovery code was just set; or a passphrase typed on a member whose roster has no anchor for it yet.
  const anchors: Array<{ kind: AnchorKind; value: string | Uint8Array; kdf: SecretKdf }> = [];
  const pass = input.newPassphrase ?? (input.passphrase && !state.anchors.has("pass") ? input.passphrase : undefined);
  if (pass) anchors.push({ kind: "pass", value: pass, kdf: newPassphraseKdf(input.iterations) });
  if (input.newRecoveryCode) anchors.push({ kind: "rec", value: input.newRecoveryCode, kdf: newRecoveryKdf() });
  if (input.newExternalKey) anchors.push({ kind: input.newExternalKey.kind, value: input.newExternalKey.secret, kdf: newPrfKdf() });
  for (const a of readOnly ? [] : anchors) {
    const next = await reanchor({ roster, state, kind: a.kind, kdf: a.kdf, keys: await secretKeys(a.value, a.kdf), currentKey: keys.get(state.epoch)!, signer: device });
    loaded = await writeRoster(plain, prefix, next, loaded);
    roster = next;
    state = await verifyRoster(roster);
    wrote = wrote || "anchored";
  }

  if (epoch0 && !keys.has(0)) keys.set(0, epoch0);
  return { keys: { current: state.epoch, keys }, roster, state, seen: { length: state.length, head: state.head }, wrote };
}

/**
 * Removes devices: a new library key sealed for everyone else. Afterwards
 * the caller re-writes the manifest-like objects under the new key
 * (manifest, settings, device records), since older ones are no longer
 * trusted.
 */
export async function removeDevices(input: {
  plain: ObjectStore;
  prefix: string;
  device: DeviceKeys;
  opened: OpenedLibrary;
  remove: string[];
  /** External keys to drop in the same write (their slots go, and the new key is never sealed for them). */
  dropExternalKeys?: Array<`pk:${string}`>;
  now?: Date;
}): Promise<OpenedLibrary> {
  if (!input.opened.roster || !input.opened.state) throw new RosterError("The device list could not be read, so no device can be removed right now.");
  const myId = (await deviceInfo(input.device)).id;
  for (let attempt = 0; ; attempt++) {
    const loaded = await readRoster(input.plain, input.prefix);
    // Another device may have written since this one opened the list: start from what is there now.
    if (!loaded.roster || loaded.roster.links.length < input.opened.roster.links.length) throw new RosterRollbackError(input.opened.roster.links.length, loaded.roster?.links.length ?? 0);
    const state = await verifyRoster(loaded.roster);
    if (state.removed.has(myId)) throw new DeviceRemovedError();
    const keys = new Map(input.opened.keys.keys);
    if (state.epoch !== input.opened.state.epoch || !keys.has(state.epoch)) {
      for (const [e, k] of await openKeys(loaded.roster, state, `dev:${myId}`, input.device.dh.privateKey)) keys.set(e, k);
    }
    const before: EpochKeys = { current: state.epoch, keys };
    let base = loaded.roster;
    let baseState = state;
    for (const kind of input.dropExternalKeys ?? []) {
      if (!baseState.anchors.has(kind)) continue;
      base = await unanchor({ roster: base, state: baseState, kind, signer: input.device, ...(input.now ? { now: input.now } : {}) });
      baseState = await verifyRoster(base);
    }
    const { roster, key } = await rotate({ roster: base, state: baseState, remove: input.remove, currentKey: keys.get(state.epoch)!, signer: input.device, ...(input.now ? { now: input.now } : {}) });
    try {
      await writeRoster(input.plain, input.prefix, roster, loaded);
    } catch (error) {
      if (error instanceof PreconditionFailedError && attempt < 3) continue;
      throw error;
    }
    const next = await verifyRoster(roster);
    const all = new Map(keys);
    all.set(next.epoch, key);
    const after: EpochKeys = { current: next.epoch, keys: all };
    await resealControlObjects(input.plain, input.prefix, before, after);
    return { keys: after, roster, state: next, seen: { length: next.length, head: next.head }, wrote: "" };
  }
}

/**
 * After a rotation the manifest, settings, device records and names are
 * sealed again under the new key: readers trust only the current epoch for
 * those, so a removed device cannot slip in its own. Each is rewritten only
 * if unchanged since read; one another device rewrote meanwhile was written
 * under the new key already, or will fail for it until its next sync.
 */
export async function resealControlObjects(plain: ObjectStore, prefix: string, before: EpochKeys, after: EpochKeys): Promise<number> {
  const from = new EncryptedObjectStore(plain, before);
  const to = new EncryptedObjectStore(plain, after);
  const keys = [manifestKey(prefix), settingsKey(prefix), deviceNamesKey(prefix), libraryNoteKey(prefix), ...(await from.list(`${normalizePrefix(prefix)}devices/`)).map((o) => o.key)];
  let done = 0;
  for (const key of keys) {
    const object = await from.get(key).catch(() => undefined);
    if (!object) continue;
    try {
      await to.put(key, object.body, { contentType: "application/json", ...(object.etag ? { ifMatch: object.etag } : {}) });
      done++;
    } catch (error) {
      if (!(error instanceof PreconditionFailedError)) throw error;
    }
  }
  return done;
}

// ---------- device records ----------

const Holds = z.object({
  /** Setting id of the secret ("secret.ai.gemini"). */
  id: z.string(),
  /** Last four characters, to tell keys apart when replacing them. */
  last4: z.string().max(4).optional(),
  /** Whether it is shared with all devices or only this one. */
  scope: z.enum(["all", "here"]).default("here"),
});

export const DeviceRecord = z
  .object({
    format: z.literal("gonnakeepthis-device"),
    id: z.string(),
    /** "browser" for now; a desktop app or phone later. */
    kind: z.string().default("browser"),
    browser: z.string().optional(),
    os: z.string().optional(),
    version: z.string().optional(),
    /** The name this device gave itself ("Firefox on Mac"); a name set by a person wins (device-names.json). */
    inferredName: z.string(),
    firstSeen: z.string(),
    lastSync: z.string(),
    holds: z.array(Holds).default([]),
    /** Other libraries this device opens (shelves a build's extras bring); the stored name stays. */
    packs: z.array(z.string()).default([]),
  })
  .passthrough();
export type DeviceRecord = z.infer<typeof DeviceRecord>;

export async function writeDeviceRecord(store: ObjectStore, prefix: string, record: DeviceRecord): Promise<void> {
  await store.put(deviceRecordKey(prefix, record.id), JSON.stringify(record), { contentType: "application/json" });
}

/** Every device record that opens and parses; others (stale epoch, removed devices' last words) are skipped. */
export async function readDeviceRecords(store: ObjectStore, prefix: string): Promise<DeviceRecord[]> {
  const out: DeviceRecord[] = [];
  for (const info of await store.list(`${normalizePrefix(prefix)}devices/`)) {
    try {
      const object = await store.get(info.key);
      const parsed = object && DeviceRecord.safeParse(JSON.parse(await object.body.text()));
      if (parsed?.success) out.push(parsed.data);
    } catch {
      // Unreadable: sealed under an older key, or not ours.
    }
  }
  return out;
}

// ---------- names ----------

export interface NameEntry {
  name: string | null;
  at: string;
}

export type DeviceNames = Map<string, NameEntry>;

export async function readDeviceNames(store: ObjectStore, prefix: string): Promise<{ names: DeviceNames; etag: string | undefined; exists: boolean }> {
  // Asked for by name only once it exists: until someone renames a device there is
  // no such file, and a browser logs every "not found" answer as an error.
  const key = deviceNamesKey(prefix);
  if (!(await store.list(key)).some((o) => o.key === key)) return { names: new Map(), etag: undefined, exists: false };
  const object = await store.get(key);
  if (!object) return { names: new Map(), etag: undefined, exists: false };
  const raw = JSON.parse(await object.body.text()) as { names?: Record<string, NameEntry> };
  return { names: new Map(Object.entries(raw.names ?? {})), etag: object.etag, exists: true };
}

const laterName = (a: NameEntry | undefined, b: NameEntry) =>
  !a || b.at > a.at || (b.at === a.at && canonical(b.name) > canonical(a.name)) ? b : a;

/** Renames a device everywhere (null: back to its own name). Newest rename wins. */
export async function renameDevice(store: ObjectStore, prefix: string, id: string, name: string | null, at: string): Promise<DeviceNames> {
  for (let attempt = 0; ; attempt++) {
    const loaded = await readDeviceNames(store, prefix);
    const names = new Map(loaded.names);
    names.set(id, laterName(names.get(id), { name: name?.trim() || null, at }));
    const options = loaded.exists ? (loaded.etag ? { ifMatch: loaded.etag } : {}) : { ifNoneMatch: "*" as const };
    try {
      await store.put(deviceNamesKey(prefix), JSON.stringify({ format: "gonnakeepthis-device-names", names: Object.fromEntries(names) }), {
        contentType: "application/json",
        ...options,
      });
      return names;
    } catch (error) {
      if (error instanceof PreconditionFailedError && attempt < 3) continue;
      throw error;
    }
  }
}

const BROWSERS: Record<string, string> = { firefox: "Firefox", chrome: "Chrome", edge: "Edge", brave: "Brave", opera: "Opera", vivaldi: "Vivaldi", arc: "Arc", safari: "Safari" };
const SYSTEMS: Record<string, string> = { mac: "Mac", win: "Windows", linux: "Linux", cros: "ChromeOS", android: "Android", ios: "iPhone" };

/** "Firefox on Mac"; "Firefox on Mac 2" when another device already has that name. */
export function inferDeviceName(browser: string | undefined, os: string | undefined, taken: Iterable<string> = []): string {
  const base = `${BROWSERS[browser ?? ""] ?? "Browser"}${os && SYSTEMS[os] ? ` on ${SYSTEMS[os]}` : ""}`;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** The name to show: what a person called it, else what it called itself. */
export function deviceName(record: Pick<DeviceRecord, "id" | "inferredName">, names: DeviceNames): string {
  return names.get(record.id)?.name ?? record.inferredName;
}

