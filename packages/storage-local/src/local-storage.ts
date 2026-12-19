import {
  assertContentHash,
  Capture,
  type LocalLibrary,
  newestFirst,
  claimJob,
  describeUnreadable,
  type EnrichmentJob,
  type JobStore,
  pickDueJob,
  readCapture,
  readStoredCapture,
  type CaptureChange,
  type UnreadableRecord,
} from "@gonnakeepthis/core";
import { Dexie, type EntityTable } from "dexie";

interface FileRow {
  contentHash: string;
  file: Blob;
}

/**
 * A small still of a file, for grids. Derived data: never synced or
 * exported, rebuilt when missing. Kept as bytes in the row: a Blob in
 * IndexedDB is a file of its own, and forty of those take ~120 ms to read
 * in a worker that just woke, which a picker on a shortcut cannot afford.
 * Rows from before hold a Blob (`thumb`) and are rewritten as bytes when read.
 */
interface ThumbRow {
  contentHash: string;
  bytes?: ArrayBuffer;
  type?: string;
  thumb?: Blob;
}

const thumbOf = (row: ThumbRow): Blob | undefined => (row.bytes ? new Blob([row.bytes], { type: row.type ?? "" }) : row.thumb);

class LibraryDb extends Dexie {
  captures!: EntityTable<Capture, "id">;
  files!: EntityTable<FileRow, "contentHash">;
  jobs!: EntityTable<EnrichmentJob, "id">;
  thumbs!: EntityTable<ThumbRow, "contentHash">;
  meta!: EntityTable<{ key: string; value: string }, "key">;

  constructor(name: string, options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    // Only indexed fields are listed; records keep the full capture shape.
    this.version(1).stores({
      captures: "id, contentHash, createdAt, updatedAt",
      files: "contentHash",
    });
    // v2: background enrichment jobs, one per capture.
    this.version(2).stores({
      captures: "id, contentHash, createdAt, updatedAt",
      files: "contentHash",
      jobs: "id, status, notBefore",
    });
    // v3: thumbnails, one per file.
    this.version(3).stores({
      captures: "id, contentHash, createdAt, updatedAt",
      files: "contentHash",
      jobs: "id, status, notBefore",
      thumbs: "contentHash",
    });
    // v4: facts about the store itself (its birth id).
    this.version(4).stores({
      captures: "id, contentHash, createdAt, updatedAt",
      files: "contentHash",
      jobs: "id, status, notBefore",
      thumbs: "contentHash",
      meta: "key",
    });
  }
}

export interface LocalStorageOptions {
  /** IndexedDB database name. Tests pass a unique one per case. */
  name?: string;
  /** Injected IndexedDB implementation, for tests outside a browser. */
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
  /**
   * Called after this instance changed records. The extension broadcasts it
   * to its other contexts, which share the database but not this object.
   */
  onChange?: (change: LibraryChange) => void;
}

/** What changed in the library. "reset" means anything may have. */
export type LibraryChange = { kind: "upsert" | "delete"; ids: string[] } | { kind: "reset" };

export const DEFAULT_DB_NAME = "gonnakeepthis-library";

/**
 * The default store: capture records and media files both live in the
 * extension's IndexedDB. Files are stored as Blobs keyed by content hash.
 *
 * Every extension context (background, library page, popup) shares the same
 * origin and therefore the same database.
 */
export class LocalStorageProvider implements LocalLibrary {
  readonly id = "local";
  readonly #db: LibraryDb;
  /** The enrichment queue, in the same database as the records it points at. */
  readonly jobs: JobStore;

  constructor(options: LocalStorageOptions = {}) {
    const dexieOptions: { indexedDB?: IDBFactory; IDBKeyRange?: typeof IDBKeyRange } = {};
    if (options.indexedDB) dexieOptions.indexedDB = options.indexedDB;
    if (options.IDBKeyRange) dexieOptions.IDBKeyRange = options.IDBKeyRange;
    this.#db = new LibraryDb(options.name ?? DEFAULT_DB_NAME, dexieOptions);
    this.jobs = new LocalJobStore(this.#db);
    this.#onChange = options.onChange;
  }

  readonly #onChange: ((change: LibraryChange) => void) | undefined;

  #notify(change: LibraryChange): void {
    try {
      this.#onChange?.(change);
    } catch (error) {
      console.warn("GonnaKeepThis: change listener failed", error);
    }
  }

  async putFile(contentHash: string, file: Blob): Promise<void> {
    assertContentHash(contentHash);
    await this.#db.files.put({ contentHash, file });
  }

  async getFile(contentHash: string): Promise<Blob | undefined> {
    return (await this.#db.files.get(contentHash))?.file;
  }

  async deleteFile(contentHash: string): Promise<void> {
    await this.#db.transaction("rw", this.#db.files, this.#db.thumbs, async () => {
      await this.#db.files.delete(contentHash);
      await this.#db.thumbs.delete(contentHash);
    });
  }

  async getThumbnail(contentHash: string): Promise<Blob | undefined> {
    return (await this.getThumbnails([contentHash])).get(contentHash);
  }

  /** Many thumbnails in one transaction: a screen of cards is one read, not one each. */
  async getThumbnails(contentHashes: readonly string[]): Promise<Map<string, Blob>> {
    const rows = await this.#db.thumbs.bulkGet([...contentHashes]);
    const out = new Map<string, Blob>();
    const old: ThumbRow[] = [];
    for (const row of rows) {
      const thumb = row && thumbOf(row);
      if (!row || !thumb) continue;
      out.set(row.contentHash, thumb);
      if (!row.bytes) old.push(row);
    }
    if (old.length) void this.#inlineThumbs(old).catch(() => undefined);
    return out;
  }

  async putThumbnail(contentHash: string, thumb: Blob): Promise<void> {
    assertContentHash(contentHash);
    await this.#db.thumbs.put({ contentHash, bytes: await thumb.arrayBuffer(), type: thumb.type });
  }

  /** Rewrites thumbnails stored as Blobs (before bytes) the first time they are read. */
  async #inlineThumbs(rows: ThumbRow[]): Promise<void> {
    const next = await Promise.all(rows.map(async (r) => ({ contentHash: r.contentHash, bytes: await r.thumb!.arrayBuffer(), type: r.thumb!.type })));
    await this.#db.transaction("rw", this.#db.thumbs, async () => {
      // Only rows still as they were: a newer thumbnail written meanwhile stays.
      const now = await this.#db.thumbs.bulkGet(next.map((r) => r.contentHash));
      await this.#db.thumbs.bulkPut(next.filter((_, i) => now[i] && !now[i]!.bytes));
    });
  }

  /** Content hashes that have a thumbnail, read from the key index only. */
  async thumbnailHashes(): Promise<Set<string>> {
    return new Set(await this.#db.thumbs.toCollection().primaryKeys());
  }

  async hasFile(contentHash: string): Promise<boolean> {
    return (await this.#db.files.where("contentHash").equals(contentHash).count()) > 0;
  }

  async putCapture(capture: Capture): Promise<void> {
    const valid = Capture.parse(capture);
    await this.#db.transaction("rw", this.#db.captures, async () => {
      // Never overwrite a record a newer version wrote with an older shape of it.
      const existing = await this.#db.captures.get(valid.id);
      const outcome = existing ? readCapture(existing) : undefined;
      if (outcome && !outcome.ok && outcome.reason === "newer") {
        throw new Error(`${valid.id} was saved by a newer version of the extension; update it to edit this item`);
      }
      await this.#db.captures.put(valid);
    });
    this.#notify({ kind: "upsert", ids: [valid.id] });
  }

  async updateCapture(id: string, change: CaptureChange): Promise<Capture | undefined> {
    const result = await this.#db.transaction("rw", this.#db.captures, async () => {
      const row = await this.#db.captures.get(id);
      if (!row) return undefined;
      const outcome = readCapture(row);
      if (!outcome.ok) throw new Error(`${id} cannot be edited by this version of the extension`);
      const next = change(outcome.capture);
      if (!next || next === outcome.capture) return { capture: outcome.capture, changed: false };
      if (next.id !== id) throw new Error("a change must not alter the record id");
      const valid = Capture.parse(next);
      await this.#db.captures.put(valid);
      return { capture: valid, changed: true };
    });
    if (result?.changed) this.#notify({ kind: "upsert", ids: [id] });
    return result?.capture;
  }

  /**
   * Older records are migrated on read; the upgraded shape is written back
   * the next time the record is saved. A record this version cannot read is
   * reported as missing here and listed by listUnreadable, never deleted.
   */
  async getCapture(id: string): Promise<Capture | undefined> {
    const row = await this.#db.captures.get(id);
    if (!row) return undefined;
    const outcome = readCapture(row);
    return outcome.ok ? outcome.capture : undefined;
  }

  /** How many records are stored, readable or not, without reading them. */
  async count(): Promise<number> {
    return this.#db.captures.count();
  }

  /** Newest first. Records this version cannot read are left out; see listUnreadable. */
  async listCaptures(): Promise<Capture[]> {
    return (await this.readAll()).captures;
  }

  async birth(): Promise<string> {
    return this.#db.transaction("rw", this.#db.meta, async () => {
      const got = await this.#db.meta.get("birth");
      if (got) return got.value;
      const value = crypto.randomUUID();
      await this.#db.meta.put({ key: "birth", value });
      return value;
    });
  }

  async listUnreadable(): Promise<UnreadableRecord[]> {
    return (await this.readAll()).unreadable;
  }

  /** Both lists from one read, for callers that want both (the library page). */
  async readAll(): Promise<{ captures: Capture[]; unreadable: UnreadableRecord[] }> {
    // One plain read, sorted here: walking the createdAt index is about twice as slow at a few thousand records.
    const rows = (await this.#db.captures.toArray()) as unknown[];
    rows.sort(newestFirst);
    const captures: Capture[] = [];
    const unreadable: UnreadableRecord[] = [];
    rows.forEach((row, i) => {
      const outcome = readStoredCapture(row);
      if (outcome.ok) captures.push(outcome.capture);
      else unreadable.push(describeUnreadable(outcome, `row ${i}`));
    });
    return { captures, unreadable };
  }

  async deleteCapture(id: string): Promise<void> {
    await this.#db.captures.delete(id);
    this.#notify({ kind: "delete", ids: [id] });
  }

  /**
   * Removes a record and, when no other record (readable or not) points at
   * its file, the file and its thumbnail: one transaction, so a crash or a
   * keep elsewhere can never leave a record without its file. Returns the
   * record as it was, or undefined when it was not there.
   */
  async removeCapture(id: string): Promise<{ capture: unknown; fileRemoved: boolean } | undefined> {
    const out = await this.#db.transaction("rw", [this.#db.captures, this.#db.files, this.#db.thumbs], async () => {
      const row = (await this.#db.captures.get(id)) as unknown;
      if (!row) return undefined;
      await this.#db.captures.delete(id);
      const hash = (row as { contentHash?: unknown }).contentHash;
      if (typeof hash !== "string") return { capture: row, fileRemoved: false };
      const others = await this.#db.captures.where("contentHash").equals(hash).count();
      if (others) return { capture: row, fileRemoved: false };
      await this.#db.files.delete(hash);
      await this.#db.thumbs.delete(hash);
      return { capture: row, fileRemoved: true };
    });
    if (out) this.#notify({ kind: "delete", ids: [id] });
    return out;
  }

  /**
   * Files and thumbnails no record points at. A keep stores its file before
   * its record, so one found here may be a keep still under way: callers
   * remove only what they found orphaned before (sweepOrphans).
   */
  async orphanFiles(): Promise<string[]> {
    return this.#db.transaction("r", [this.#db.captures, this.#db.files, this.#db.thumbs], async () => {
      const used = new Set((await this.#db.captures.orderBy("contentHash").uniqueKeys()) as string[]);
      const files = (await this.#db.files.toCollection().primaryKeys()) as string[];
      const thumbs = (await this.#db.thumbs.toCollection().primaryKeys()) as string[];
      return [...new Set([...files, ...thumbs])].filter((h) => !used.has(h));
    });
  }

  /** Content hashes readable records keep as a file ("file", not "link") that have no file stored. */
  async filesMissing(): Promise<string[]> {
    return this.#db.transaction("r", [this.#db.captures, this.#db.files], async () => {
      const have = new Set((await this.#db.files.toCollection().primaryKeys()) as string[]);
      const missing = new Set<string>();
      await this.#db.captures.each((row) => {
        const r = row as unknown as { contentHash?: unknown; media?: { stored?: unknown } };
        if (typeof r.contentHash === "string" && r.media?.stored !== "link" && !have.has(r.contentHash)) missing.add(r.contentHash);
      });
      return [...missing];
    });
  }

  /** Removes these files and thumbnails if still no record points at them; returns the ones removed. */
  async removeOrphans(hashes: readonly string[]): Promise<string[]> {
    if (!hashes.length) return [];
    return this.#db.transaction("rw", [this.#db.captures, this.#db.files, this.#db.thumbs], async () => {
      const removed: string[] = [];
      for (const hash of hashes) {
        if (await this.#db.captures.where("contentHash").equals(hash).count()) continue;
        await this.#db.files.delete(hash);
        await this.#db.thumbs.delete(hash);
        removed.push(hash);
      }
      return removed;
    });
  }

  /** Captures that point at a file; used to decide whether a file is orphaned. */
  async capturesWithHash(contentHash: string): Promise<Capture[]> {
    const rows: unknown[] = await this.#db.captures.where("contentHash").equals(contentHash).toArray();
    return rows.flatMap((row) => {
      const outcome = readCapture(row);
      return outcome.ok ? [outcome.capture] : [];
    });
  }

  /** Writes a raw row as-is. For tests that need records from other versions. */
  async putRawForTest(row: unknown): Promise<void> {
    await this.#db.captures.put(row as Capture);
  }

  /**
   * Removes everything, as clear() does, but only when `allow` agrees after
   * seeing every record: the check and the removal are one transaction, so
   * nothing written in between is lost. The library also gets a new birth
   * id, so a sync base taken before can never be read as "all deleted here".
   * Returns false, changing nothing, when refused.
   */
  async clearIf(allow: (captures: readonly Capture[], unreadable: number, files: readonly string[]) => boolean): Promise<boolean> {
    const tables = [this.#db.captures, this.#db.files, this.#db.jobs, this.#db.thumbs, this.#db.meta];
    const done = await this.#db.transaction("rw", tables, async () => {
      const rows = (await this.#db.captures.toArray()) as unknown[];
      const captures: Capture[] = [];
      let unreadable = 0;
      for (const row of rows) {
        const outcome = readStoredCapture(row);
        if (outcome.ok) captures.push(outcome.capture);
        else unreadable += 1;
      }
      // A keep stores its file before its record: a file no record points at may be a keep half done.
      const files = (await this.#db.files.toCollection().primaryKeys()) as string[];
      if (!allow(captures, unreadable, files)) return false;
      await this.#db.captures.clear();
      await this.#db.files.clear();
      await this.#db.jobs.clear();
      await this.#db.thumbs.clear();
      await this.#db.meta.delete("birth");
      return true;
    });
    if (done) this.#notify({ kind: "reset" });
    return done;
  }

  /** Remove everything. Used by tests and by "reset library". */
  async clear(): Promise<void> {
    await this.#db.transaction("rw", [this.#db.captures, this.#db.files, this.#db.jobs, this.#db.thumbs], async () => {
      await this.#db.captures.clear();
      await this.#db.files.clear();
      await this.#db.jobs.clear();
      await this.#db.thumbs.clear();
    });
    this.#notify({ kind: "reset" });
  }

  close(): void {
    this.#db.close();
  }
}

class LocalJobStore implements JobStore {
  readonly #db: LibraryDb;
  constructor(db: LibraryDb) {
    this.#db = db;
  }
  get(id: string) {
    return this.#db.jobs.get(id);
  }
  async put(job: EnrichmentJob) {
    await this.#db.jobs.put(job);
  }
  async delete(id: string) {
    await this.#db.jobs.delete(id);
  }
  list() {
    return this.#db.jobs.toArray();
  }
  /** One read-write transaction, so two wake-ups can never claim the same job. */
  claimNext(now: Date, leaseMs: number): Promise<EnrichmentJob | undefined> {
    return this.#db.transaction("rw", this.#db.jobs, async () => {
      const candidates = await this.#db.jobs.where("status").anyOf("queued", "running").toArray();
      const due = pickDueJob(candidates, now);
      if (!due) return undefined;
      const claimed = claimJob(due, now, leaseMs);
      await this.#db.jobs.put(claimed);
      return claimed;
    });
  }
}

