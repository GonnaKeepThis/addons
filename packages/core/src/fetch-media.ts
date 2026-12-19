import type { Capture } from "./capture";
import { sha256Hex } from "./hash";
import { type StorageProvider, updateCapture } from "./storage";

export const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

export type LoadedMedia =
  /** `verified`: the bytes match the saved hash. False when the source now serves a different file (re-encoded, replaced). */
  | { ok: true; file: Blob; from: "library" | "source"; verified: boolean }
  | { ok: false; reason: "gone" | "failed"; error: string };

export interface LoadOptions {
  fetch?: typeof fetch;
  /** Store the fetched file and mark the item "file", e.g. because it was just used. Only for verified bytes. */
  keep?: boolean;
  now?: () => Date;
}

/**
 * The file of an item, wherever it is: the library, else (for link-only
 * items) its original at the source, checked against the saved hash. A
 * source that answers 404/410, or serves different bytes, is recorded on the
 * item (`media.sourceGoneAt`) so the library can say so and offer the
 * thread instead. Every place that uses a file goes through here.
 */
export async function loadMedia(storage: StorageProvider, capture: Capture, options: LoadOptions = {}): Promise<LoadedMedia> {
  const stored = await storage.getFile(capture.contentHash);
  if (stored) return { ok: true, file: stored, from: "library", verified: true };
  if (capture.media.stored !== "link") return { ok: false, reason: "failed", error: "The file is missing from the library." };

  const now = options.now ?? (() => new Date());
  const markGone = () =>
    updateCapture(storage, capture.id, (c) =>
      c.media.sourceGoneAt ? undefined : { ...c, media: { ...c.media, sourceGoneAt: now().toISOString() } },
    ).catch(() => undefined);

  let response: Response;
  try {
    const url = new URL(capture.source.originalMediaUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, reason: "failed", error: "not a web address" };
    response = await (options.fetch ?? fetch)(url, { credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    return { ok: false, reason: "failed", error: `Could not reach the source: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (response.status === 404 || response.status === 410) {
    await markGone();
    return { ok: false, reason: "gone", error: "The original was removed from where it was posted." };
  }
  if (!response.ok) return { ok: false, reason: "failed", error: `The source answered HTTP ${response.status}.` };
  const blob = await response.blob();
  if (blob.size > MAX_MEDIA_BYTES || blob.type.startsWith("text/html")) {
    await markGone();
    return { ok: false, reason: "gone", error: "The source no longer serves the file." };
  }
  const buffer = await blob.arrayBuffer();
  const verified = (await sha256Hex(buffer)) === capture.contentHash;
  const file = new Blob([buffer], { type: capture.media.mimeType || blob.type });
  if (!verified) await markGone();
  else if (options.keep) {
    await storage.putFile(capture.contentHash, file);
    await updateCapture(storage, capture.id, (c) => {
      const { sourceGoneAt: _gone, ...media } = c.media;
      return { ...c, media: { ...media, stored: "file" }, updatedAt: now().toISOString() };
    });
  }
  return { ok: true, file, from: "source", verified };
}
