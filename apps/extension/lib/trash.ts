import { readCapture, type StorageProvider } from "@gonnakeepthis/core";
import { deleteCaptureAndFile, type RemovedPictures } from "@gonnakeepthis/library";
import { TrashStore } from "@gonnakeepthis/storage-local";

/**
 * Recently removed: every picture that leaves the library on this device,
 * kept 30 days with its file (packages/storage-local trash-store.ts), so
 * any removal can be taken back: one by hand here, one another device made
 * (sync), a wipe from a lost device or a slip. Its own database: the
 * library, its export and sync never see it. Only the person's own library
 * goes through it; a shared shelf's removals are its people's call.
 */
let store: TrashStore | undefined;
export const libraryTrash = () => (store ??= new TrashStore());

/** What removing and restoring need of the trash (tests pass one in memory). */
export type Bin = Pick<TrashStore, "put" | "get" | "remove">;

/** Why a picture is in the trash. "sync": another device deleted it. "here": removed on this device. */
export type TrashReason = "sync" | "here";

/** Removes a picture from the library, into Recently removed first. */
export async function removeToTrash(
  local: StorageProvider,
  id: string,
  trash: Bin = libraryTrash(),
  now = new Date(),
  /** lib/removed-pictures.ts in the add-on; left out in tests. */
  removed?: RemovedPictures,
): Promise<void> {
  await deleteCaptureAndFile(local, id, removed, { trash, reason: "here" satisfies TrashReason, now });
}

/**
 * Puts records back into the library, newer than the delete, so the next
 * sync brings them back on every device too. A picture kept again since it
 * was removed stays as it is now: the newer record wins and the trash copy
 * goes. Returns how many are in the library afterwards.
 */
export async function restoreFromTrash(
  local: StorageProvider,
  ids: readonly string[],
  trash: Bin = libraryTrash(),
  now = new Date(),
  /** lib/removed-pictures.ts in the add-on; left out in tests. */
  removed?: RemovedPictures,
): Promise<number> {
  let restored = 0;
  for (const id of ids) {
    const row = await trash.get(id);
    if (!row) continue;
    const outcome = readCapture(row.record);
    if (!outcome.ok) continue;
    if (await local.getCapture(id)) {
      await trash.remove([id]);
      restored += 1;
      continue;
    }
    let capture = outcome.capture;
    const at = new Date(Math.max(now.getTime(), Date.parse(capture.updatedAt) + 1)).toISOString();
    // Written even when a file of that hash is here: it may be one no record points at, which the orphan sweep could take between a look and the record.
    if (row.file) await local.putFile(capture.contentHash, row.file);
    else if (capture.media.stored === "file" && !(await local.getFile(capture.contentHash))) {
      // Removed without its file (a full disk, a file already lost): back as a link to where it was found, when there is one.
      if (!/^https?:/.test(capture.source.originalMediaUrl) || capture.made || capture.edited) continue;
      capture = { ...capture, media: { ...capture.media, stored: "link" } };
    }
    // Putting back is the person's act: stamped as their edit, so a sync that saw the delete (one running now, or one
    // with no base) keeps it instead of deleting it again (sync's personTouchedAt). Tags merge as a set, so this
    // stamp changes no merge.
    await local.putCapture({ ...capture, updatedAt: at, clock: { ...capture.clock, tags: at } });
    await removed?.forget?.([outcome.capture.contentHash]).catch(() => undefined);
    await trash.remove([id]);
    restored += 1;
  }
  return restored;
}
