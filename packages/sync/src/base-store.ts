import { Capture } from "@gonnakeepthis/core";

/**
 * What this browser and the remote agreed on at the end of the last sync.
 * It is what turns "missing on one side" into either "deleted there" or
 * "new here", and what lets the merge tell edited fields from untouched ones.
 * Per device and per remote library; never uploaded.
 */
export interface SyncBase {
  /** The remote library this base belongs to (its manifest's libraryId). */
  libraryId: string;
  /** Which remote it was taken against (endpoint, bucket, prefix). */
  remoteId: string;
  syncedAt: string;
  captures: Map<string, Capture>;
  /**
   * The remote manifest's ETag, kept only when that sync ended with both
   * sides holding exactly `captures`. While the remote still has this ETag
   * and the local library still equals `captures`, a sync has nothing to do.
   */
  manifestEtag?: string;
  /** The highest manifest sequence number this device has seen, so an older manifest served again is refused. */
  seq?: number;
  /**
   * Deletes this device has taken in: the remote's tombstones for records
   * that were absent here when the last sync ended. A record that is here
   * again under such a tombstone was kept again after the delete.
   */
  gone?: Map<string, string>;
  /** The local store's birth id when this base was taken (StorageProvider.birth). */
  localBirth?: string;
}

export interface SyncBaseStore {
  load(): Promise<SyncBase | undefined>;
  save(base: SyncBase): Promise<void>;
  clear(): Promise<void>;
}

export class MemorySyncBaseStore implements SyncBaseStore {
  base: SyncBase | undefined;
  async load() {
    return this.base && { ...this.base, captures: new Map(this.base.captures), ...(this.base.gone ? { gone: new Map(this.base.gone) } : {}) };
  }
  async save(base: SyncBase) {
    this.base = { ...base, captures: new Map(base.captures), ...(base.gone ? { gone: new Map(base.gone) } : {}) };
  }
  async clear() {
    this.base = undefined;
  }
}

/**
 * The base as a plain JSON row, the shape every persistent store keeps
 * (IndexedDB in the add-on, SQLite outside a browser). Maps become an array and an
 * object; a store writes the row as it is and reads it back with baseFromRow.
 */
export interface SyncBaseRow {
  libraryId: string;
  remoteId: string;
  syncedAt: string;
  captures: unknown[];
  manifestEtag?: string;
  seq?: number;
  gone?: Record<string, string>;
  localBirth?: string;
}

export function baseToRow(base: SyncBase): SyncBaseRow {
  return {
    libraryId: base.libraryId,
    remoteId: base.remoteId,
    syncedAt: base.syncedAt,
    captures: [...base.captures.values()],
    ...(base.manifestEtag ? { manifestEtag: base.manifestEtag } : {}),
    ...(base.seq !== undefined ? { seq: base.seq } : {}),
    ...(base.gone?.size ? { gone: Object.fromEntries(base.gone) } : {}),
    ...(base.localBirth ? { localBirth: base.localBirth } : {}),
  };
}

/** Records that no longer parse are dropped, and then the ETag with them: the base is no longer what was agreed. */
export function baseFromRow(row: SyncBaseRow): SyncBase {
  const captures = new Map<string, Capture>();
  for (const raw of row.captures) {
    const parsed = Capture.safeParse(raw);
    if (parsed.success) captures.set(parsed.data.id, parsed.data);
  }
  const base: SyncBase = { libraryId: row.libraryId, remoteId: row.remoteId, syncedAt: row.syncedAt, captures };
  if (row.manifestEtag && captures.size === row.captures.length) base.manifestEtag = row.manifestEtag;
  if (typeof row.seq === "number") base.seq = row.seq;
  if (typeof row.localBirth === "string") base.localBirth = row.localBirth;
  if (row.gone && typeof row.gone === "object") base.gone = new Map(Object.entries(row.gone).filter(([, at]) => typeof at === "string"));
  return base;
}
