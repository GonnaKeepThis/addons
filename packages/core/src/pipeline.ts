import { CAPTURE_SCHEMA_VERSION, Capture, type CaptureDraft } from "./capture";
import { sha256Hex } from "./hash";
import { withSighting } from "./history";
import { type StorageProvider, updateCapture } from "./storage";
import { mediaInfoOf } from "./upgrade";

export interface PipelineOptions {
  /** Injected for deterministic tests. */
  now?: () => Date;
  /**
   * "link" keeps only the record (and whatever the caller derives from the
   * file, like a thumbnail); the file itself is not stored. Default "file".
   */
  store?: "file" | "link";
}

/**
 * Turns an adapter's draft into a validated capture record. The capture id is
 * the content hash, so saving the same file twice is idempotent.
 */
export async function buildCapture(draft: CaptureDraft, options: PipelineOptions = {}): Promise<Capture> {
  const now = (options.now ?? (() => new Date()))().toISOString();
  const buffer = await draft.file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const contentHash = await sha256Hex(buffer);

  return Capture.parse({
    schemaVersion: CAPTURE_SCHEMA_VERSION,
    id: contentHash,
    contentHash,
    createdAt: now,
    updatedAt: now,
    media: mediaInfoOf(bytes, draft.file.type, options.store ?? "file"),
    source: draft.source,
    context: draft.context,
    user: {},
    usage: {},
    ...(draft.made ? { made: draft.made } : {}),
    ...(draft.edited ? { edited: draft.edited } : {}),
  });
}

export type SaveResult =
  | { status: "saved"; capture: Capture }
  /** `newContext`: the file was known, and this place was added to its sightings. */
  | { status: "duplicate"; capture: Capture; newContext: boolean };

/**
 * Saves a draft. An exact duplicate keeps everything the user and the AI
 * wrote; if it was found somewhere new, that place and its conversation are
 * added as a sighting, because each context says more about when the
 * reaction gets used.
 */
export async function saveDraft(
  draft: CaptureDraft,
  storage: StorageProvider,
  options: PipelineOptions = {},
): Promise<SaveResult> {
  const capture = await buildCapture(draft, options);
  // An item whose file was replaced by a better original keeps its first id,
  // so the same file is looked up by hash too.
  const existing = (await storage.getCapture(capture.id)) ?? (await storage.capturesWithHash?.(capture.contentHash))?.[0];
  if (existing) {
    const seenAt = (options.now ?? (() => new Date()))().toISOString();
    const sighting = { source: draft.source, context: draft.context, seenAt };
    // Kept again with files on: a link-only item gets its file now.
    // Only with the very file the record points at: a replaced item's first id names its older, lesser file.
    const upgrade = existing.media.stored === "link" && (options.store ?? "file") === "file" && existing.contentHash === capture.contentHash;
    if (upgrade) await storage.putFile(existing.contentHash, draft.file);
    const change = (current: Capture) => {
      const seen = withSighting(current, sighting);
      if (!upgrade) return seen;
      const base = seen ?? current;
      const { sourceGoneAt: _gone, ...media } = base.media;
      return { ...base, media: { ...media, stored: "file" as const }, updatedAt: seenAt };
    };
    const updated = withSighting(existing, sighting) || upgrade ? await updateCapture(storage, existing.id, change) : undefined;
    return { status: "duplicate", capture: updated ?? existing, newContext: !!updated && !!withSighting(existing, sighting) };
  }
  // File first: a record must never point at a missing file.
  if (capture.media.stored === "file") await storage.putFile(capture.contentHash, draft.file);
  await storage.putCapture(capture);
  return { status: "saved", capture };
}
