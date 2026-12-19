import { baseFromRow, baseToRow, type SyncBase, type SyncBaseRow, type SyncBaseStore } from "./base-store";
import type { DeviceRows, MakeDeviceKeys } from "./device-store";
import type { DeviceKeys } from "./roster";
import { Dexie, type EntityTable } from "dexie";

/**
 * Sync's two small stores in the browser's IndexedDB, each in a database of
 * its own beside the library's. Only the add-on imports this file
 * (@gonnakeepthis/sync/indexeddb); the rest of sync knows the stores by their
 * interfaces, so a program outside the browser can keep the same state in
 * SQLite and the system's keychain and never load Dexie. Names, versions and
 * row shapes are as before: an existing browser reads what it wrote.
 */

type BaseRow = SyncBaseRow & { key: "base" };

class SyncDb extends Dexie {
  state!: EntityTable<BaseRow, "key">;
  constructor(name: string, options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    this.version(1).stores({ state: "key" });
  }
}

interface IdbOptions {
  name?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

const dexieOptions = (options: IdbOptions) => {
  const out: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange } = {};
  if (options.indexedDB) out.indexedDB = options.indexedDB;
  if (options.IDBKeyRange) out.IDBKeyRange = options.IDBKeyRange;
  return out;
};

export const DEFAULT_SYNC_DB = "gonnakeepthis-sync";

/** The base in its own IndexedDB database, next to the library's. */
export class IndexedDbSyncBaseStore implements SyncBaseStore {
  readonly #db: SyncDb;

  constructor(options: IdbOptions = {}) {
    this.#db = new SyncDb(options.name ?? DEFAULT_SYNC_DB, dexieOptions(options));
  }

  async load(): Promise<SyncBase | undefined> {
    const row = await this.#db.state.get("base");
    return row && baseFromRow(row);
  }

  async save(base: SyncBase): Promise<void> {
    await this.#db.state.put({ key: "base", ...baseToRow(base) });
  }

  async clear(): Promise<void> {
    await this.#db.state.clear();
  }

  close(): void {
    this.#db.close();
  }
}

interface Row {
  key: string;
  value: unknown;
}

class DeviceDb extends Dexie {
  rows!: EntityTable<Row, "key">;
  constructor(name: string, options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    this.version(1).stores({ rows: "key" });
  }
}

export const DEFAULT_DEVICE_DB = "gonnakeepthis-device";

/**
 * This device's rows in IndexedDB. The private keys are kept as
 * non-extractable CryptoKeys, stored as they are (IndexedDB keeps them
 * opaque), so even the add-on's own code cannot read their bytes out.
 */
export class IndexedDbDeviceRows implements DeviceRows {
  readonly #db: DeviceDb;

  constructor(options: IdbOptions = {}) {
    this.#db = new DeviceDb(options.name ?? DEFAULT_DEVICE_DB, dexieOptions(options));
  }

  /** Non-extractable CryptoKeys, stored as they are: IndexedDB keeps them opaque. */
  async keys(make: MakeDeviceKeys): Promise<DeviceKeys> {
    const row = await this.#db.rows.get("self");
    if (row) return row.value as DeviceKeys;
    // Made outside the transaction (WebCrypto would let it commit early); the first one stored wins.
    const made = await make({ extractable: false });
    return this.#db.transaction("rw", this.#db.rows, async () => {
      const raced = await this.#db.rows.get("self");
      if (raced) return raced.value as DeviceKeys;
      await this.#db.rows.put({ key: "self", value: made });
      return made;
    });
  }

  async get(key: string): Promise<unknown> {
    return (await this.#db.rows.get(key))?.value;
  }

  update(key: string, change: (before: unknown) => unknown): Promise<unknown> {
    return this.#db.transaction("rw", this.#db.rows, async () => {
      const before = (await this.#db.rows.get(key))?.value;
      const next = change(before);
      if (next === undefined || next === before) return before;
      await this.#db.rows.put({ key, value: next });
      return next;
    });
  }

  async clear(): Promise<void> {
    await this.#db.rows.clear();
  }
}
