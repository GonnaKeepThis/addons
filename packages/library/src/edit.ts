import type { RemovalBin, RemovedPictures } from "./removed";
import { type Capture, mergeUses, type StorageProvider, type UseEvent } from "@gonnakeepthis/core";

/** Tags are case-insensitive and whitespace-normalised: "  Smug  Agreement" -> "smug agreement". */
export function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Splits "a, b,c" into normalised, de-duplicated tags. */
export function parseTags(raw: string): string[] {
  return uniq(raw.split(",").map(normalizeTag).filter(Boolean));
}

function uniq(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

const stamp = (capture: Capture, now: Date): Capture => ({ ...capture, updatedAt: now.toISOString() });

export function withTags(capture: Capture, tags: readonly string[], now = new Date()): Capture {
  return stamp({ ...capture, user: { ...capture.user, tags: uniq(tags.map(normalizeTag).filter(Boolean)) } }, now);
}

export function addTags(capture: Capture, tags: readonly string[], now = new Date()): Capture {
  return withTags(capture, [...capture.user.tags, ...tags], now);
}

export function removeTag(capture: Capture, tag: string, now = new Date()): Capture {
  const drop = normalizeTag(tag);
  return withTags(
    capture,
    capture.user.tags.filter((t) => t !== drop),
    now,
  );
}

export function withFavourite(capture: Capture, favourite: boolean, now = new Date()): Capture {
  return stamp({ ...capture, user: { ...capture.user, favourite } }, now);
}

/** Sets or lifts the person's "not for AI". The field is present only while set. */
export function withNotForAi(capture: Capture, notForAi: boolean, now = new Date()): Capture {
  const { notForAi: _old, ...rest } = capture.user;
  return stamp({ ...capture, user: notForAi ? { ...rest, notForAi: true } : rest }, now);
}

/**
 * Sets or lifts the NSFW mark (source.nsfw). A site sets it as a picture is
 * kept; the person's own correction is written over it and, being the later
 * edit of the source, is the one that syncs.
 */
export function withNsfw(capture: Capture, nsfw: boolean, now = new Date()): Capture {
  if (capture.source.nsfw === nsfw) return capture;
  return stamp({ ...capture, source: { ...capture.source, nsfw } }, now);
}

export function withNotes(capture: Capture, notes: string, now = new Date()): Capture {
  const { notes: _old, ...rest } = capture.user;
  const trimmed = notes.trim();
  return stamp({ ...capture, user: trimmed ? { ...rest, notes: trimmed } : rest }, now);
}

/**
 * Records one use (copy, download, insert), with where it went and what it
 * replied to when known. Ranking leans on this.
 */
export function withUse(capture: Capture, now = new Date(), where: Omit<UseEvent, "at"> = {}): Capture {
  const at = now.toISOString();
  const event: UseEvent = { at, ...where };
  if (event.replyTo) event.replyTo = event.replyTo.slice(0, 500);
  const query = event.query?.replace(/\s+/g, " ").trim().slice(0, 100);
  if (query) event.query = query;
  else delete event.query;
  return stamp(
    { ...capture, usage: { count: capture.usage.count + 1, lastUsedAt: at, recent: mergeUses(capture.usage.recent, [event]) } },
    now,
  );
}

/** Every tag a capture can be found by: the user's plus the AI's. */
export function allTags(capture: Capture): string[] {
  return uniq([...capture.user.tags, ...(capture.ai?.tags ?? []), ...(capture.ai?.intents ?? [])]);
}

/** Tag -> number of captures carrying it, most common first. */
export function tagCounts(captures: readonly Capture[]): Array<[tag: string, count: number]> {
  const counts = new Map<string, number>();
  for (const c of captures) for (const t of allTags(c)) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * The tags worth a chip in the filter strip: the user's own and the AI's short
 * tags, not the AI's "post it when" phrases (still searchable and filterable).
 */
export function stripTagCounts(captures: readonly Capture[]): Array<[tag: string, count: number]> {
  const counts = new Map<string, number>();
  for (const c of captures)
    for (const t of uniq([...c.user.tags, ...(c.ai?.tags ?? [])]))
      if (t.split(/\s+/).length <= 3) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** A refusal for want of room (IndexedDB's QuotaExceededError, in any of its wrappings). */
function isFull(error: unknown): boolean {
  for (let e = error as { name?: string; message?: string; inner?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 4; depth++) {
    if (e.name === "QuotaExceededError" || /quota|disk is full|no space/i.test(`${e.name ?? ""} ${e.message ?? ""}`)) return true;
    e = (e.inner ?? e.cause) as typeof e;
  }
  return false;
}

/**
 * Deletes a capture, then its file if no other record still points at it.
 * With a `bin`, the record and its file go there first, and nothing is
 * deleted when that fails: a removal can always be taken back. Stores that
 * can (removeCapture) remove the record and its file in one transaction;
 * others record first, since a dangling file is harmless and a record
 * without its file is not (and the add-on sweeps dangling files).
 * `removed`: notes that the person took the picture out, so imports leave it out.
 */
export async function deleteCaptureAndFile(
  storage: StorageProvider,
  id: string,
  removed?: RemovedPictures,
  bin?: { trash: RemovalBin; reason: string; now?: Date },
): Promise<void> {
  const capture = await storage.getCapture(id);
  if (!capture) return;
  if (bin) {
    const file = await storage.getFile(capture.contentHash).catch(() => undefined);
    const row = { id, record: capture, deletedAt: (bin.now ?? new Date()).toISOString(), reason: bin.reason };
    // A disk too full for a second copy of the file is when a person most needs to remove things: the
    // record alone goes to the bin (it can come back as a link to where it was found). Anything else stops the removal.
    await bin.trash.put({ ...row, ...(file ? { file } : {}) }).catch((error: unknown) => {
      if (!file || !isFull(error)) throw error;
      return bin.trash.put(row);
    });
  }
  let fileGone: boolean;
  if (storage.removeCapture) {
    fileGone = !!(await storage.removeCapture(id))?.fileRemoved;
  } else {
    await storage.deleteCapture(id);
    const others = storage.capturesWithHash
      ? (await storage.capturesWithHash(capture.contentHash)).length > 0
      : (await storage.listCaptures()).some((c) => c.contentHash === capture.contentHash);
    fileGone = !others;
    if (fileGone) await storage.deleteFile(capture.contentHash);
  }
  if (fileGone) await removed?.add([capture.contentHash]).catch(() => undefined);
}
