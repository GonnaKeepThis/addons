import type { Capture } from "./capture";
import { stampClock } from "./clock";
import type { JobStore } from "./jobs";
import type { UnreadableRecord } from "./migrate";

/**
 * A place files and records can live. Files are keyed by content hash, so
 * writes are idempotent and can never conflict.
 */
export interface StorageProvider {
  readonly id: string;
  putFile(contentHash: string, file: Blob): Promise<void>;
  getFile(contentHash: string): Promise<Blob | undefined>;
  deleteFile(contentHash: string): Promise<void>;
  putCapture(capture: Capture): Promise<void>;
  getCapture(id: string): Promise<Capture | undefined>;
  listCaptures(): Promise<Capture[]>;
  deleteCapture(id: string): Promise<void>;
  /**
   * Records the store holds but this version cannot read (newer schema or
   * damage). They are left out of listCaptures, and anything that compares
   * lists (sync, cleanup) must treat these ids as present, never as deleted.
   */
  listUnreadable?(): Promise<UnreadableRecord[]>;
  /**
   * Read, change and write one record atomically. Stores that can do it
   * (IndexedDB transactions) implement this; see updateCapture below.
   */
  updateCapture?(id: string, change: CaptureChange): Promise<Capture | undefined>;
  /**
   * Records whose file has this hash. Usually the one whose id is the hash,
   * but an item whose file was replaced by a better original keeps its first
   * id (see replaceOriginal).
   */
  capturesWithHash?(contentHash: string): Promise<Capture[]>;
  /**
   * Removes a record, and its file when no other record points at it, in one
   * step that cannot be cut in half. Stores that can (IndexedDB transactions)
   * implement it; deleteCaptureAndFile (packages/library) falls back to
   * separate calls. `capture` is the record as stored, unread.
   */
  removeCapture?(id: string): Promise<{ capture: unknown; fileRemoved: boolean } | undefined>;
  /**
   * A random id made the first time it is asked for, and kept as long as the
   * store's data is. A store that was erased and made again (Firefox removing
   * an add-on's storage, a profile copied without it) answers a new one, so
   * sync can tell a library that vanished from one a person emptied.
   */
  birth?(): Promise<string>;
}

/**
 * A change to apply to the newest stored copy of a record. Return the new
 * record, or undefined to leave it as it is. Must be synchronous and pure so
 * a store can run it inside a transaction.
 */
export type CaptureChange = (current: Capture) => Capture | undefined;

/**
 * The one way to edit a stored record. Several contexts write the same
 * library (the library page, the background worker's AI and hashing passes,
 * sync, the picker), so an edit is a change applied to whatever is stored
 * now, never a snapshot written back over it. Writing back a snapshot
 * silently undoes whatever another context wrote in between.
 *
 * Returns the record as stored afterwards, or undefined if it does not exist.
 */
export async function updateCapture(
  storage: StorageProvider,
  id: string,
  edit: CaptureChange,
  /** stamp: false for writes that are not edits (sync applying a merge, which carries its own clock). */
  options: { stamp?: boolean } = {},
): Promise<Capture | undefined> {
  // Every edit records when each field it changed was edited, for field-by-field sync merges.
  const change: CaptureChange =
    options.stamp === false
      ? edit
      : (current) => {
          const next = edit(current);
          return next && next !== current ? stampClock(current, next) : next;
        };
  if (storage.updateCapture) return storage.updateCapture(id, change);
  const current = await storage.getCapture(id);
  if (!current) return undefined;
  const next = change(current);
  if (!next || next === current) return current;
  await storage.putCapture(next);
  return next;
}

/**
 * The library kept on this device: what the add-on's IndexedDB store
 * (storage-local) is, and what any other store must be (a folder of files
 * with an index, say), so screens and passes written against it run on
 * either. Every such store passes the same contract tests
 * (packages/compat/src/library-contract.ts).
 */
export interface LocalLibrary extends StorageProvider {
  /** The enrichment queue, in the same store as the records it points at. */
  readonly jobs: JobStore;
  updateCapture(id: string, change: CaptureChange): Promise<Capture | undefined>;
  capturesWithHash(contentHash: string): Promise<Capture[]>;
  listUnreadable(): Promise<UnreadableRecord[]>;
  birth(): Promise<string>;
  hasFile(contentHash: string): Promise<boolean>;
  /** A small still of a file, for grids. Derived: never synced or exported. */
  getThumbnail(contentHash: string): Promise<Blob | undefined>;
  /** Many at once: a screen of cards is one read. Missing ones are left out. */
  getThumbnails(contentHashes: readonly string[]): Promise<Map<string, Blob>>;
  putThumbnail(contentHash: string, thumb: Blob): Promise<void>;
  /** Content hashes that have a thumbnail. */
  thumbnailHashes(): Promise<Set<string>>;
  /** How many records are stored, readable or not. */
  count(): Promise<number>;
  /** Readable records newest first, and the ones this version cannot read, from one read. */
  readAll(): Promise<{ captures: Capture[]; unreadable: UnreadableRecord[] }>;
  /** Removes every record, file, thumbnail and job. */
  clear(): Promise<void>;
  /**
   * clear(), but only when `allow` agrees after seeing every record, with
   * no write from anywhere coming between the look and the removal. Also
   * gives the library a new birth id. False, changing nothing, when refused.
   * `files` are the content hashes of every stored file: one no record
   * points at may be a keep half done (its file stored before its record).
   */
  clearIf(allow: (captures: readonly Capture[], unreadable: number, files: readonly string[]) => boolean): Promise<boolean>;
}

/**
 * The order a library lists in: newest first by createdAt, ties by id
 * descending. Works on raw stored rows, which may lack either field.
 */
export function newestFirst(a: unknown, b: unknown): number {
  const at = (r: unknown, key: "createdAt" | "id") => {
    const v = (r as Record<string, unknown> | null)?.[key];
    return typeof v === "string" ? v : "";
  };
  const ca = at(a, "createdAt");
  const cb = at(b, "createdAt");
  if (ca !== cb) return ca < cb ? 1 : -1;
  const ia = at(a, "id");
  const ib = at(b, "id");
  return ia === ib ? 0 : ia < ib ? 1 : -1;
}

/** A file key: a SHA-256 hex digest. Stores refuse anything else. */
export function assertContentHash(contentHash: string): void {
  if (!/^[0-9a-f]{64}$/.test(contentHash)) {
    throw new Error(`not a SHA-256 hex digest: ${contentHash}`);
  }
}
