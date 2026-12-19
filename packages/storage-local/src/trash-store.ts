import { Dexie, type EntityTable } from "dexie";

/**
 * What sync deleted on this device because another device deleted it: the
 * record and its file, kept for a while so a wrong or malicious delete from
 * elsewhere can be undone here. Its own database, apart from the library's:
 * the library, its export and sync never see it.
 */
export interface TrashRow {
  id: string;
  /** The record as it was, as stored (validated by whoever restores it). */
  record: unknown;
  file?: Blob;
  deletedAt: string;
  /** Why: "sync" (another device deleted it). */
  reason: string;
  /** The device that deleted it (roster id), when known. */
  by?: string;
}

class TrashDb extends Dexie {
  items!: EntityTable<TrashRow, "id">;
  constructor(name: string, options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    this.version(1).stores({ items: "id, deletedAt" });
  }
}

export interface TrashStoreOptions {
  name?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
  /** Kept this long. Default 30 days. */
  keepDays?: number;
}

export const DEFAULT_TRASH_DB = "gonnakeepthis-trash";

export class TrashStore {
  readonly #db: TrashDb;
  readonly #keepMs: number;

  constructor(options: TrashStoreOptions = {}) {
    const dexieOptions: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange } = {};
    if (options.indexedDB) dexieOptions.indexedDB = options.indexedDB;
    if (options.IDBKeyRange) dexieOptions.IDBKeyRange = options.IDBKeyRange;
    this.#db = new TrashDb(options.name ?? DEFAULT_TRASH_DB, dexieOptions);
    this.#keepMs = (options.keepDays ?? 30) * 864e5;
  }

  async put(row: TrashRow): Promise<void> {
    await this.#db.items.put(row);
  }

  /** Newest first. */
  async list(): Promise<TrashRow[]> {
    return (await this.#db.items.orderBy("deletedAt").toArray()).reverse();
  }

  get(id: string): Promise<TrashRow | undefined> {
    return this.#db.items.get(id);
  }

  async count(): Promise<number> {
    return this.#db.items.count();
  }

  async remove(ids: readonly string[]): Promise<void> {
    await this.#db.items.bulkDelete([...ids]);
  }

  async prune(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.#keepMs).toISOString();
    return this.#db.items.where("deletedAt").below(cutoff).delete();
  }
}
