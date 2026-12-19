import { CAPTURE_SCHEMA_VERSION, Capture } from "./capture";

/**
 * Upgrades a stored record from one schema version to the next. Gets the raw
 * object as it was stored and returns it in the next version's shape, with
 * `schemaVersion` set to the next version.
 */
export type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

/**
 * MIGRATIONS[n] turns a version n record into version n + 1. Every change to
 * the stored shape bumps CAPTURE_SCHEMA_VERSION and adds one entry here, so
 * records from any earlier version still open. Adding an optional field is a
 * change too: an older install would drop it when it writes the record back.
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  // 2: sightings (other places the same file was kept from) and recent uses.
  1: (r) => ({
    ...r,
    sightings: [],
    usage: { ...(r.usage as Record<string, unknown> | undefined), recent: [] },
  }),
  // 3: context.caption and context.mediaText, both optional.
  2: (r) => r,
  // 4: media.stored ("file" for everything saved so far) and media.sourceGoneAt.
  3: (r) => ({ ...r, media: { ...(r.media as Record<string, unknown> | undefined), stored: "file" } }),
  // 5: media.originalFoundAt, optional; the id may now differ from contentHash.
  4: (r) => r,
  // 6: made (GIF maker recipe), optional.
  5: (r) => r,
  // 7: made.recipe.cropKeys (a crop that moves), optional.
  6: (r) => r,
  // 8: edited (AI image action), optional.
  7: (r) => r,
  // 9: made.recipe.format "image" (a still edited in the editor: PNG or JPEG).
  8: (r) => r,
  // 10: made.recipe.erase and caption x (text lifted off the picture), optional.
  9: (r) => r,
  // 11: made.recipe.areas (blurred or pixelated parts), optional.
  10: (r) => r,
  // 12: clock (per-field edit times for sync merges), optional.
  11: (r) => r,
  // 13: clock.tags, when the person's own tags last changed. Unknown for tags
  // from before, so those count as changed when the record last was.
  12: (r) => {
    const tags = (r.user as { tags?: unknown } | undefined)?.tags;
    const clock = r.clock as Record<string, unknown> | undefined;
    if (!Array.isArray(tags) || tags.length === 0 || clock?.tags || typeof r.updatedAt !== "string") return r;
    return { ...r, clock: { ...clock, tags: r.updatedAt } };
  },
  // 14: pictureText (words read off the picture on the device), optional.
  13: (r) => r,
  // 15: context.above, context.postText and context.flair (more of the thread, for tagging), optional.
  14: (r) => r,
  // 16: usage.recent[].query (what was typed to find it), optional.
  15: (r) => r,
  // 17: user.notForAi (the person's "not for AI") and source.closed (a place only invited people see), both optional.
  16: (r) => r,
  // 18: added (who put it into a pack, and when), optional; only a pack's copy has it.
  17: (r) => r,
};

export type ReadOutcome =
  | { ok: true; capture: Capture; migrated: boolean }
  /** Written by a newer version of the extension. Keep it untouched. */
  | { ok: false; reason: "newer"; id: string | undefined; version: number }
  /** Damaged, or a shape no migration explains. Keep it untouched too. */
  | { ok: false; reason: "invalid"; id: string | undefined; error: string };

const idOf = (raw: unknown) => {
  const id = (raw as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : undefined;
};

/**
 * Runs `raw` through the migration chain up to `target`. Records with no
 * schemaVersion are treated as version 1, the first one shipped.
 */
export function upgradeRecord(
  raw: Record<string, unknown>,
  target: number,
  migrations: Readonly<Record<number, Migration>>,
): { record: Record<string, unknown>; from: number } | { newer: number } | { gap: number } {
  const from = typeof raw.schemaVersion === "number" ? raw.schemaVersion : 1;
  if (from > target) return { newer: from };
  let record = raw;
  for (let v = from; v < target; v++) {
    const step = migrations[v];
    if (!step) return { gap: v };
    record = { ...step(record), schemaVersion: v + 1 };
  }
  return { record, from };
}

/**
 * The one way to turn a stored or imported record into a Capture. Never
 * throws: what cannot be read is reported so the caller can keep it aside
 * instead of treating it as gone.
 */
export function readCapture(
  raw: unknown,
  options: { target?: number; migrations?: Readonly<Record<number, Migration>> } = {},
): ReadOutcome {
  const id = idOf(raw);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, reason: "invalid", id, error: "not an object" };
  }
  const upgraded = upgradeRecord(
    raw as Record<string, unknown>,
    options.target ?? CAPTURE_SCHEMA_VERSION,
    options.migrations ?? MIGRATIONS,
  );
  if ("newer" in upgraded) return { ok: false, reason: "newer", id, version: upgraded.newer };
  if ("gap" in upgraded) return { ok: false, reason: "invalid", id, error: `no migration from version ${upgraded.gap}` };
  const parsed = Capture.safeParse(upgraded.record);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return { ok: false, reason: "invalid", id, error: `${where}${issue?.message ?? "invalid"}` };
  }
  return { ok: true, capture: parsed.data, migrated: upgraded.from !== (options.target ?? CAPTURE_SCHEMA_VERSION) };
}

/** A record kept aside because this version cannot read it. */
export interface UnreadableRecord {
  id: string;
  reason: "newer" | "invalid";
  detail: string;
}

export function describeUnreadable(outcome: Extract<ReadOutcome, { ok: false }>, fallbackId: string): UnreadableRecord {
  return {
    id: outcome.id ?? fallbackId,
    reason: outcome.reason,
    detail: outcome.reason === "newer" ? `written by a newer version (schema ${outcome.version})` : outcome.error,
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStamp = (v: unknown) => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v);
const HASH = /^[0-9a-f]{64}$/;

/**
 * Whether a stored row at the current version has every field the library's
 * code reads without checking. Not a full validation: the row was validated
 * by Capture.parse when it was written (putCapture, updateCapture), so a
 * bulk read only guards against damage, cheaply.
 */
function looksWritten(r: Record<string, unknown>): boolean {
  const { media, source, context, user, usage, ai, pictureText } = r;
  return (
    r.schemaVersion === CAPTURE_SCHEMA_VERSION &&
    typeof r.id === "string" &&
    r.id.length > 0 &&
    typeof r.contentHash === "string" &&
    HASH.test(r.contentHash) &&
    isStamp(r.createdAt) &&
    isStamp(r.updatedAt) &&
    isObject(media) &&
    typeof media.mimeType === "string" &&
    typeof media.byteSize === "number" &&
    typeof media.animated === "boolean" &&
    (media.stored === "file" || media.stored === "link") &&
    isObject(source) &&
    typeof source.site === "string" &&
    typeof source.permalink === "string" &&
    typeof source.originalMediaUrl === "string" &&
    typeof source.nsfw === "boolean" &&
    isObject(context) &&
    Array.isArray(context.replies) &&
    Array.isArray(r.sightings) &&
    isObject(user) &&
    Array.isArray(user.tags) &&
    typeof user.favourite === "boolean" &&
    isObject(usage) &&
    typeof usage.count === "number" &&
    Array.isArray(usage.recent) &&
    (ai === undefined || (isObject(ai) && Array.isArray(ai.tags) && Array.isArray(ai.intents))) &&
    (pictureText === undefined || (isObject(pictureText) && typeof pictureText.text === "string")) &&
    (r.made === undefined || isObject(r.made)) &&
    (r.edited === undefined || isObject(r.edited)) &&
    (r.clock === undefined || isObject(r.clock))
  );
}

/**
 * readCapture for the bulk reads of a whole library (listCaptures,
 * readAll). A row already at the current version that looks as it was
 * written is taken as is: running the full schema over 5,000 rows costs
 * ~70 ms in a worker and ~180 ms in a page, on every open of the picker or
 * the library. Anything else (older rows, damage) goes through readCapture,
 * so migrations and the unreadable list work exactly as before.
 */
export function readStoredCapture(raw: unknown): ReadOutcome {
  if (isObject(raw) && looksWritten(raw)) return { ok: true, capture: raw as unknown as Capture, migrated: false };
  return readCapture(raw);
}
