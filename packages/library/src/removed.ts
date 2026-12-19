/**
 * Pictures the person took out of the library, by content hash. Imports
 * leave these out unless the person asks to bring them back, so nothing
 * removed by hand returns by itself (a folder run again, new Reddit saves).
 * A picture kept again by hand is simply in the library again: the record
 * only matters while a picture is not there.
 */
export interface RemovedPictures {
  /** Which of these hashes were removed. */
  has(hashes: readonly string[]): Promise<Set<string>>;
  add(hashes: readonly string[]): Promise<void>;
  /** A removal taken back (Undo, Recently removed): imports may bring these again. */
  forget?(hashes: readonly string[]): Promise<void>;
}

/** In memory, for tests and the shells without storage. */
export function removedInMemory(initial: Iterable<string> = []): RemovedPictures & { readonly all: Set<string> } {
  const all = new Set(initial);
  return {
    all,
    has: async (hashes) => new Set(hashes.filter((h) => all.has(h))),
    add: async (hashes) => void hashes.forEach((h) => all.add(h)),
    forget: async (hashes) => void hashes.forEach((h) => all.delete(h)),
  };
}

/**
 * Where a removed picture waits before it is gone for good (the add-on's
 * Recently removed, 30 days): the record as it was and its file.
 */
export interface RemovalBin {
  put(row: { id: string; record: unknown; file?: Blob; deletedAt: string; reason: string }): Promise<void>;
}
