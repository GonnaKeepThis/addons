import type { Capture, MediaInfo } from "./capture";
import { sha256Hex } from "./hash";
import { imageDimensions, isAnimated, sniffMimeType } from "./media";
import { type StorageProvider, updateCapture } from "./storage";

/** What the bytes of a file say about it, as stored in `Capture.media`. */
export function mediaInfoOf(bytes: Uint8Array, declaredType: string, stored: "file" | "link" = "file"): MediaInfo {
  const mimeType = sniffMimeType(bytes) ?? (declaredType || "application/octet-stream");
  return {
    mimeType,
    byteSize: bytes.byteLength,
    animated: isAnimated(mimeType, bytes),
    ...imageDimensions(mimeType, bytes),
    stored,
  };
}

const area = (m: Pick<MediaInfo, "width" | "height">) => (m.width ?? 0) * (m.height ?? 0);
const ratio = (m: Pick<MediaInfo, "width" | "height">) => (m.width && m.height ? m.width / m.height : undefined);

export type UpgradeVerdict = { better: true } | { better: false; why: string };

/**
 * Whether `next` is a better file of the same picture than `current`. The
 * caller has already checked it looks the same (perceptual hash); this
 * checks it is not worse in any way that matters for a reaction:
 *
 * - an animation stays an animation, and a GIF is not traded for a video
 *   or WebP (a GIF pastes and plays anywhere);
 * - same shape (aspect ratio within 3 %), so it is not a crop;
 * - at least as many pixels. With the same pixels, a GIF replacing a
 *   WebP/MP4 or a bigger file of the same format counts: recompressed
 *   copies are smaller.
 */
export function compareMedia(current: MediaInfo, next: MediaInfo): UpgradeVerdict {
  if (current.animated && !next.animated) return { better: false, why: "the other file is a still" };
  const gif = (m: MediaInfo) => m.mimeType === "image/gif";
  if (gif(current) && !gif(next)) return { better: false, why: "the other file is not a GIF" };
  const a = ratio(current);
  const b = ratio(next);
  if (a && b && Math.abs(a - b) / a > 0.03) return { better: false, why: "the other file has a different shape" };
  const ca = area(current);
  const na = area(next);
  if (ca && na && na < ca) return { better: false, why: "the other file is smaller" };
  if (ca && na && na > ca) return { better: true };
  if (gif(next) && !gif(current)) return { better: true };
  if (next.mimeType === current.mimeType && next.byteSize > current.byteSize) return { better: true };
  return { better: false, why: "the other file is no better" };
}

export type ReplaceResult =
  | { status: "replaced"; capture: Capture; previousHash: string }
  /** The record changed or went away while the file downloaded. */
  | { status: "stale" }
  /** Another item already holds exactly this file. */
  | { status: "exists"; otherId: string };

/**
 * Swaps an item's file for a better original, keeping everything else: its
 * id, tags, AI fields, uses, sightings. The new file is stored first, the
 * record then points at it, and the old file is dropped once nothing uses
 * it. A link-only item stays link-only, pointing at the better address.
 */
export async function replaceOriginal(
  storage: StorageProvider,
  capture: Capture,
  file: Blob,
  url: string,
  options: { now?: () => Date; perceptualHash?: string } = {},
): Promise<ReplaceResult> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const contentHash = await sha256Hex(buffer);
  if (contentHash === capture.contentHash) return { status: "stale" };
  const other = storage.capturesWithHash
    ? (await storage.capturesWithHash(contentHash))[0]
    : await storage.getCapture(contentHash);
  if (other && other.id !== capture.id) return { status: "exists", otherId: other.id };

  const now = (options.now ?? (() => new Date()))().toISOString();
  const keepsFile = capture.media.stored === "file";
  const media: MediaInfo = { ...mediaInfoOf(bytes, file.type, capture.media.stored), originalFoundAt: now };
  const stored = new Blob([buffer], { type: media.mimeType });
  if (keepsFile) await storage.putFile(contentHash, stored);
  const previousHash = capture.contentHash;
  const updated = await updateCapture(storage, capture.id, (current) => {
    if (current.contentHash !== previousHash) return undefined;
    const next: Capture = {
      ...current,
      contentHash,
      media: { ...media, stored: current.media.stored },
      source: { ...current.source, originalMediaUrl: url },
      updatedAt: now,
    };
    if (options.perceptualHash) next.perceptualHash = options.perceptualHash;
    return next;
  });
  if (!updated || updated.contentHash !== contentHash) {
    if (keepsFile) await dropIfUnused(storage, contentHash);
    return { status: "stale" };
  }
  await dropIfUnused(storage, previousHash);
  return { status: "replaced", capture: updated, previousHash };
}

async function dropIfUnused(storage: StorageProvider, contentHash: string): Promise<void> {
  const users = (await storage.listCaptures()).some((c) => c.contentHash === contentHash);
  const unreadable = ((await storage.listUnreadable?.()) ?? []).length > 0;
  if (!users && !unreadable) await storage.deleteFile(contentHash);
}
