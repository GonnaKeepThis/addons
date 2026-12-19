import type { SeenRoster } from "./devices";
import { type DeviceKeys, newDeviceKeys } from "./roster";

/** Makes new key pairs; `extractable` only for a store that keeps them as plain data. */
export type MakeDeviceKeys = (options: { extractable?: boolean }) => Promise<DeviceKeys>;

/**
 * Where a device keeps its own rows: its key pairs and, per library, the
 * newest roster it accepted ("seen:<libraryId>"). The add-on keeps them in
 * IndexedDB (sync/indexeddb IndexedDbDeviceRows); outside a browser they
 * can live in SQLite, with the keys in the system's keychain.
 */
export interface DeviceRows {
  /**
   * This device's key pairs: made with `make` and stored the first time,
   * the same ones for every caller afterwards, however many ask at once.
   * How they are kept is the store's: IndexedDB keeps the CryptoKeys
   * opaque as they are; a keychain keeps them exported, and they come back
   * non-extractable.
   */
  keys(make: MakeDeviceKeys): Promise<DeviceKeys>;
  get(key: string): Promise<unknown>;
  /**
   * Reads the row, calls `change` with it and writes what it returns, as one
   * step no other writer can come between. `change` is synchronous; returning
   * undefined or the same value writes nothing. Resolves with the row as stored.
   */
  update(key: string, change: (before: unknown) => unknown): Promise<unknown>;
  /** Everything, keys included. */
  clear(): Promise<void>;
}

/** A device's rows in memory, for tests. */
export class MemoryDeviceRows implements DeviceRows {
  readonly rows = new Map<string, unknown>();
  async keys(make: MakeDeviceKeys): Promise<DeviceKeys> {
    const held = this.rows.get("self");
    if (held) return held as DeviceKeys;
    const made = await make({});
    return (await this.update("self", (before) => before ?? made)) as DeviceKeys;
  }
  async get(key: string) {
    return this.rows.get(key);
  }
  async update(key: string, change: (before: unknown) => unknown) {
    const before = this.rows.get(key);
    const next = change(before);
    if (next === undefined || next === before) return before;
    this.rows.set(key, next);
    return next;
  }
  async clear() {
    this.rows.clear();
  }
}

export class DeviceStore {
  readonly #rows: DeviceRows;
  #keys: Promise<DeviceKeys> | undefined;

  constructor(rows: DeviceRows) {
    this.#rows = rows;
  }

  /** This device's keys, made the first time they are needed. */
  keys(): Promise<DeviceKeys> {
    this.#keys ??= this.#rows.keys(newDeviceKeys).catch((error) => {
      this.#keys = undefined;
      throw error;
    });
    return this.#keys;
  }

  async seen(libraryId: string): Promise<SeenRoster | undefined> {
    return (await this.#rows.get(`seen:${libraryId}`)) as SeenRoster | undefined;
  }

  /** Only ever moves forward. */
  async saveSeen(libraryId: string, seen: SeenRoster): Promise<void> {
    await this.#rows.update(`seen:${libraryId}`, (before) =>
      !before || seen.length >= (before as SeenRoster).length ? seen : undefined,
    );
  }

  /** Forgets everything, keys included: the device is a new one afterwards. */
  async clear(): Promise<void> {
    this.#keys = undefined;
    await this.#rows.clear();
  }
}

/** A library's id for the roster: derived from its first key, so it is the same wherever the bucket is reached from. */
export async function libraryIdOf(masterKey: Uint8Array): Promise<string> {
  const k = await crypto.subtle.importKey("raw", masterKey as Uint8Array<ArrayBuffer>, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("gonnakeepthis library id v1") }, k, 128);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
