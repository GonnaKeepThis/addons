import { Dexie, type EntityTable } from "dexie";

/** One diary row: the event plus a store-assigned sequence number. */
export interface DiaryRow {
  seq?: number;
  at: string;
  kind: string;
  [field: string]: unknown;
}

class DiaryDb extends Dexie {
  events!: EntityTable<DiaryRow, "seq">;
  constructor(name: string, options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    this.version(1).stores({ events: "++seq, at, kind" });
  }
}

export interface DiaryStoreOptions {
  name?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
  /** Older events are dropped. Default a year. */
  keepDays?: number;
  /** At most this many events; the oldest go first. */
  maxEvents?: number;
}

export const DEFAULT_DIARY_DB = "gonnakeepthis-diary";

/**
 * The usage diary's own database, apart from the library's: wiping one never
 * touches the other, and the library export and sync never see it. Rows are
 * validated by the caller (packages/library/src/diary/events.ts).
 */
export class DiaryStore {
  readonly #db: DiaryDb;
  readonly #keepMs: number;
  readonly #max: number;
  #writes = 0;

  constructor(options: DiaryStoreOptions = {}) {
    const dexieOptions: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange } = {};
    if (options.indexedDB) dexieOptions.indexedDB = options.indexedDB;
    if (options.IDBKeyRange) dexieOptions.IDBKeyRange = options.IDBKeyRange;
    this.#db = new DiaryDb(options.name ?? DEFAULT_DIARY_DB, dexieOptions);
    this.#keepMs = (options.keepDays ?? 365) * 864e5;
    this.#max = options.maxEvents ?? 100_000;
  }

  async add(event: DiaryRow): Promise<void> {
    const { seq: _drop, ...row } = event;
    await this.#db.events.add(row as DiaryRow);
    // Trimming is cheap but not free: once every hundred writes.
    if (++this.#writes % 100 === 1) await this.prune();
  }

  /** Oldest first. */
  async all(): Promise<DiaryRow[]> {
    return this.#db.events.orderBy("seq").toArray();
  }

  count(): Promise<number> {
    return this.#db.events.count();
  }

  /** The newest event of a kind, if any. */
  async latest(kind: string): Promise<DiaryRow | undefined> {
    return this.#db.events.where("kind").equals(kind).last();
  }

  async clear(): Promise<void> {
    await this.#db.events.clear();
  }

  /** Puts back rows taken by clear() (Undo). */
  async restore(rows: readonly DiaryRow[]): Promise<void> {
    await this.#db.events.bulkPut(rows.map((r) => ({ ...r })));
  }

  async prune(now = new Date()): Promise<void> {
    const cutoff = new Date(now.getTime() - this.#keepMs).toISOString();
    await this.#db.events.where("at").below(cutoff).delete();
    const extra = (await this.#db.events.count()) - this.#max;
    if (extra > 0) {
      const keys = await this.#db.events.orderBy("seq").limit(extra).primaryKeys();
      await this.#db.events.bulkDelete(keys);
    }
  }
}
