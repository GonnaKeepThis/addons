import { type Capture, loadMedia, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import type { FrameOptions } from "./frames";
import { perceptualHashOf } from "./phash";
import { makeThumbnail, stillSource } from "./stills";

/** The local store's thumbnail table, as derive needs it. */
export interface ThumbnailStore {
  getThumbnail(contentHash: string): Promise<Blob | undefined>;
  putThumbnail(contentHash: string, thumb: Blob): Promise<void>;
  thumbnailHashes(): Promise<Set<string>>;
}

export interface DeriveOptions extends FrameOptions {
  /** Items per call; the caller asks again while work remains. */
  limit?: number;
  now?: () => Date;
}

/**
 * Fills in what can be computed from the file alone, without AI: the
 * perceptual hash (variant groups) and the grid thumbnail. Each file is
 * decoded once for both. Runs after saves, when the worker starts and when
 * the library opens, so imported, synced and older items catch up without a
 * migration. Returns how many items it changed.
 */
export async function backfillDerived(storage: StorageProvider & ThumbnailStore, options: DeriveOptions = {}): Promise<number> {
  const limit = options.limit ?? 50;
  const now = options.now ?? (() => new Date());
  const thumbed = await storage.thumbnailHashes();
  const todo = (await storage.listCaptures())
    // A link-only item whose source is gone has nothing left to derive from.
    .filter((c) => (!c.perceptualHash || !thumbed.has(c.contentHash)) && !(c.media.stored === "link" && c.media.sourceGoneAt))
    .slice(0, limit);
  let done = 0;
  for (const c of todo) {
    try {
      if (await deriveOne(storage, c, thumbed, options, now)) done++;
    } catch (error) {
      console.warn("GonnaKeepThis: could not derive", c.id, error);
    }
  }
  return done;
}

async function deriveOne(
  storage: StorageProvider & ThumbnailStore,
  c: Capture,
  thumbed: Set<string>,
  options: FrameOptions,
  now: () => Date,
): Promise<boolean> {
  // Link-only items (synced or imported ones) are fetched from the source for this.
  const loaded = await loadMedia(storage, c);
  if (!loaded.ok || !loaded.verified) return false;
  return deriveFromFile(storage, c, loaded.file, thumbed, options, now);
}

/**
 * Thumbnail and perceptual hash from a file in hand. Used right after a
 * link-only save, while the downloaded file still exists.
 */
export async function deriveFromFile(
  storage: StorageProvider & ThumbnailStore,
  c: Capture,
  file: Blob,
  thumbed: Set<string>,
  options: FrameOptions = {},
  now: () => Date = () => new Date(),
): Promise<boolean> {
  const still = await stillSource(file, c, options);
  if (!still) return false;
  let changed = false;
  if (!thumbed.has(c.contentHash)) {
    await storage.putThumbnail(c.contentHash, await makeThumbnail(still));
    thumbed.add(c.contentHash);
    changed = true;
  }
  if (!c.perceptualHash) {
    const hash = await perceptualHashOf(still);
    if (hash) {
      // Applied to the stored record: the user may have edited it while the file decoded.
      await updateCapture(storage, c.id, (latest) =>
        latest.perceptualHash ? undefined : { ...latest, perceptualHash: hash, updatedAt: now().toISOString() },
      );
      changed = true;
    }
  }
  return changed;
}
