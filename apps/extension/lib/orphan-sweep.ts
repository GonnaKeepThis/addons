import { TrashStore } from "@gonnakeepthis/storage-local";
import { platform, updateValue } from "./platform";

/**
 * Files no record points at: a keep stores its file before its record, so
 * a worker stopped between the two (or a removal from before removals were
 * one transaction) leaves a file nobody can see, taking space for ever.
 * A file found orphaned is taken only when it was already orphaned at a
 * sweep at least an hour before (a keep still under way has its record by
 * then), and even then it waits 30 days in a store of its own: a keep,
 * import or sync that saw the file "already here" and wrote its record just
 * as the sweep took it finds it again at the next sweep (heal). A person's
 * removed pictures are never these: removals go to Recently removed
 * (lib/trash.ts) with their own copy of the file.
 */
export const ORPHANS_KEY = "gonnakeepthis:orphan-files";
const WAIT_MS = 60 * 60_000;

interface Seen {
  hashes: string[];
  at: number;
}

export interface OrphanLibrary {
  orphanFiles(): Promise<string[]>;
  removeOrphans(hashes: readonly string[]): Promise<string[]>;
  filesMissing(): Promise<string[]>;
  getFile(contentHash: string): Promise<Blob | undefined>;
  putFile(contentHash: string, file: Blob): Promise<void>;
}

export type Quarantine = Pick<TrashStore, "put" | "get" | "remove" | "prune">;
let held: TrashStore | undefined;
const orphanStore = () => (held ??= new TrashStore({ name: "gonnakeepthis-orphan-files" }));

/** One sweep; returns how many files were taken and how many put back. */
export async function sweepOrphans(library: OrphanLibrary, now = Date.now(), quarantine: Quarantine = orphanStore()): Promise<{ taken: number; healed: number }> {
  // Heal first: a record whose file the sweep took gets it back.
  let healed = 0;
  for (const hash of await library.filesMissing()) {
    const row = await quarantine.get(hash);
    if (!row?.file) continue;
    await library.putFile(hash, row.file);
    await quarantine.remove([hash]);
    healed += 1;
  }
  await quarantine.prune(new Date(now)).catch(() => 0);

  const before = (await platform().storage.get(ORPHANS_KEY))[ORPHANS_KEY] as Seen | undefined;
  if (before && Array.isArray(before.hashes) && now - before.at < WAIT_MS && now >= before.at) return { taken: 0, healed };
  const found = await library.orphanFiles();
  const earlier = new Set(before && Array.isArray(before.hashes) ? before.hashes : []);
  const due = found.filter((h) => earlier.has(h));
  // Copied out before they go; the removal checks again, in one transaction, that no record points at them.
  for (const hash of due) {
    const file = await library.getFile(hash).catch(() => undefined);
    if (file) await quarantine.put({ id: hash, record: null, file, deletedAt: new Date(now).toISOString(), reason: "orphan" });
  }
  const removed = new Set(await library.removeOrphans(due));
  const kept = due.filter((h) => !removed.has(h));
  if (kept.length) await quarantine.remove(kept);
  const left = found.filter((h) => !removed.has(h));
  await updateValue(ORPHANS_KEY, (): Seen => ({ hashes: left, at: now }));
  return { taken: removed.size, healed };
}
