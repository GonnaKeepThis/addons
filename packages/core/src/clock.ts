import type { Capture, FieldClock } from "./capture";

/**
 * Per-field edit times, so two browsers that edited the same record between
 * syncs can be merged field by field (see mergeRecords).
 *
 * Each value is a hybrid logical clock stamp written as an ISO time: the
 * wall time of the edit, but never earlier than one millisecond after any
 * time the record already carries. So an edit made after seeing another
 * edit always orders after it, even on a browser whose clock is behind;
 * only truly concurrent edits are ordered by wall time.
 */
export const CLOCK_FIELDS = ["favourite", "notes", "notForAi", "ai", "made", "edited", "file", "source", "context", "perceptualHash", "pictureText"] as const;
export type ClockField = (typeof CLOCK_FIELDS)[number];

/** Everything an edit stamps: the registers, and the person's own tags (a set, merged as one; see FieldClock). */
const STAMPED_FIELDS = [...CLOCK_FIELDS, "tags"] as const;
type StampedField = (typeof STAMPED_FIELDS)[number];

/** The value a clock entry stands for. `file` is the file and what is known about it, which travel together. */
export function fieldValue(c: Capture, field: StampedField): unknown {
  switch (field) {
    case "tags":
      return [...c.user.tags].sort();
    case "favourite":
      return c.user.favourite;
    case "notes":
      return c.user.notes;
    case "notForAi":
      return c.user.notForAi === true;
    case "file":
      return { contentHash: c.contentHash, media: c.media };
    default:
      return c[field];
  }
}

/** When this field was last edited; records from before schema 12 have only the record's time. */
export const stampOf = (c: Capture, field: ClockField): string => c.clock?.[field] ?? c.updatedAt;

/**
 * The latest time a person changed the record, as far as it can tell: their
 * tags, favourite, notes, their "not for AI", or an edit to the picture itself. A use, AI output
 * or a file swap is not one. A value with no time of its own (set before the
 * clock existed) counts as changed when the record last was; a value never
 * set counts as never changed.
 */
export function personTouchedAt(c: Capture): string | undefined {
  const set: Record<"tags" | "favourite" | "notes" | "notForAi" | "made" | "edited", boolean> = {
    tags: c.user.tags.length > 0,
    favourite: c.user.favourite,
    notes: !!c.user.notes,
    notForAi: c.user.notForAi === true,
    made: !!c.made,
    edited: !!c.edited,
  };
  let latest: string | undefined;
  for (const [field, has] of Object.entries(set) as [keyof typeof set, boolean][]) {
    // A cut or an edit says itself when it was made.
    const own = field === "made" ? c.made?.madeAt : field === "edited" ? c.edited?.editedAt : undefined;
    const at = c.clock?.[field] ?? own ?? (has ? c.updatedAt : undefined);
    if (at && (!latest || at > latest)) latest = at;
  }
  return latest;
}

/** The latest time a record carries anywhere. */
export function latestStamp(c: Capture): string {
  let latest = c.updatedAt;
  for (const v of Object.values(c.clock ?? {})) if (v && v > latest) latest = v;
  return latest;
}

/** A stamp after everything `seen`, at `now` when the clock allows. */
export function nextStamp(seen: string, now: number): string {
  const after = Date.parse(seen) + 1;
  return new Date(Number.isFinite(after) && after > now ? after : now).toISOString();
}

/**
 * Stamps the fields `after` changed relative to `before`. A field whose clock
 * entry the change set itself (a merge carrying the other side's time) is
 * left as it is. Pure.
 */
export function stampClock(before: Capture, after: Capture, now = Date.now()): Capture {
  const changed = STAMPED_FIELDS.filter(
    (f) => !same(fieldValue(before, f), fieldValue(after, f)) && before.clock?.[f] === after.clock?.[f],
  );
  if (changed.length === 0) return after;
  const wall = after.updatedAt !== before.updatedAt ? Math.max(Date.parse(after.updatedAt) || 0, 0) : now;
  const stamp = nextStamp(latestStamp(before), wall);
  const clock: FieldClock = { ...after.clock };
  for (const f of changed) clock[f] = stamp;
  return { ...after, clock, updatedAt: stamp > after.updatedAt ? stamp : after.updatedAt };
}

/** Structural equality for JSON-shaped values; key order does not matter. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  // Undefined-valued keys count as absent, like they do in JSON.
  const ak = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const bk = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A total order on JSON values, for breaking exact ties the same way on every browser. */
export function canonical(v: unknown): string {
  if (v === undefined) return "";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
