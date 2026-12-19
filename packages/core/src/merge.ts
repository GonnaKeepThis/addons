import { CAPTURE_SCHEMA_VERSION, type Capture, type FieldClock } from "./capture";
import { type ClockField, canonical, fieldValue, same, stampOf } from "./clock";
import { mergeSightings, mergeUses } from "./history";

const untouched = (c: Capture) => !c.clock?.notForAi && !c.user.notForAi;

/**
 * Merges two copies of one record, field by field. `base` is the copy both
 * sides agreed on at the last sync; without one (first sync, an import, a
 * different bucket) the same rules run two-way.
 *
 * Every field has a merge type, so no browser's edit is lost to another's:
 * - registers (favourite, notForAi, ai, made, edited, the file, source, context,
 *   perceptualHash, pictureText): last writer wins by the field's clock stamp (clock.ts),
 *   exact ties broken by value so every browser picks the same one. Records
 *   from before schema 12 have no stamps: there a field one side changed
 *   since the base takes that side's value, and only a field both changed
 *   falls back to the record's updatedAt.
 * - notes: text the user typed, so when both sides changed it since the
 *   base, the later text comes first and the other side's is kept below it
 *   instead of dropped.
 * - user tags: a set; added on either side stays, removed on either side
 *   goes (without a base: union, so nothing is removed).
 * - use count: each side's uses since the base add up (without a base: the
 *   higher count). Recent uses and sightings: union. lastUsedAt: latest.
 * - made and edited: never dropped once a side has them (they describe how
 *   the file was made, and nothing removes them). pictureText the same: a
 *   side without it has only not read the picture yet.
 * - a file kept on either side stays kept; a better original found on
 *   either side wins over the first file.
 *
 * Deterministic and symmetric in local/remote (apart from tag order), so any
 * number of browsers converge whatever order they sync in.
 */
export function mergeRecords(base: Capture | undefined, local: Capture, remote: Capture): Capture {
  if (same(local, remote)) return local;
  if (base && same(local, base)) return remote;
  if (base && same(remote, base)) return local;

  const clock: FieldClock = {};
  /** Which side's value a register takes. */
  const side = (field: ClockField): Capture => {
    const l = fieldValue(local, field);
    const r = fieldValue(remote, field);
    // Both sides stamped: a last-writer-wins register, no base needed. An
    // edit is always stamped after the value it replaced (clock.ts), so this
    // also picks the changed side when only one side changed.
    if (local.clock?.[field] && remote.clock?.[field]) return later(local, remote, field);
    // "Not for AI" was born with its clock: a side that neither set it nor stamped it never
    // touched it, so the other side's word stands, however late this side changed something else.
    if (field === "notForAi" && untouched(local) !== untouched(remote)) return untouched(local) ? remote : local;
    if (base) {
      const b = fieldValue(base, field);
      if (same(l, b) && !same(r, b)) return remote;
      if (same(r, b) && !same(l, b)) return local;
    }
    return later(local, remote, field);
  };
  const register = <T>(field: ClockField): T => {
    const from = side(field);
    // Same value on both sides: keep the later stamp, so the clock converges too.
    const stamp = same(fieldValue(local, field), fieldValue(remote, field)) ? maxStamp(local.clock?.[field], remote.clock?.[field]) : from.clock?.[field];
    if (stamp) clock[field] = stamp;
    return fieldValue(from, field) as T;
  };

  // The file: one side's better original wins over the other's first file; otherwise a register.
  const found = (c: Capture) => c.media.originalFoundAt ?? "";
  let file: { contentHash: string; media: Capture["media"] };
  if (local.contentHash !== remote.contentHash && found(local) !== found(remote)) {
    const best = found(local) > found(remote) ? local : remote;
    file = fieldValue(best, "file") as typeof file;
    if (best.clock?.file) clock.file = best.clock.file;
  } else {
    file = register("file");
  }

  const favourite = register<boolean>("favourite");
  const notes = mergeNotes(base, local, remote, clock);
  const notForAi = register<boolean>("notForAi");
  const ai = register<Capture["ai"]>("ai");
  const made = presence("made", register<Capture["made"]>("made"), local, remote, clock);
  const edited = presence("edited", register<Capture["edited"]>("edited"), local, remote, clock);
  const perceptualHash = register<string | undefined>("perceptualHash");
  // Nothing takes the words read off a picture away: a copy without them is only one not read yet.
  const pictureText = presence("pictureText", register<Capture["pictureText"]>("pictureText"), local, remote, clock);
  let source = register<Capture["source"]>("source");
  const context = register<Capture["context"]>("context");

  // The NSFW mark rides in source, which other writes restamp (a better original's address, the AI's
  // read of the thread). A mark only one side changed since the base is that side's, whoever wrote source last.
  if (base && local.source.nsfw !== remote.source.nsfw) {
    const was = base.source.nsfw;
    const nsfw = local.source.nsfw === was ? remote.source.nsfw : remote.source.nsfw === was ? local.source.nsfw : source.nsfw;
    if (nsfw !== source.nsfw) source = { ...source, nsfw };
  }
  // The address follows the file it was found at.
  const fileSide = [local, remote].find((c) => c.contentHash === file.contentHash && c.media.originalFoundAt);
  if (fileSide && source.originalMediaUrl !== fileSide.source.originalMediaUrl) source = { ...source, originalMediaUrl: fileSide.source.originalMediaUrl };
  // A file kept on either side stays kept: dropping to link-only is never a merge outcome.
  if ([local, remote].some((c) => c.media.stored === "file" && c.contentHash === file.contentHash)) file = { ...file, media: { ...file.media, stored: "file" } };

  const lastUsedAt = maxStamp(local.usage.lastUsedAt, remote.usage.lastUsedAt);
  const count = base
    ? Math.max(local.usage.count, remote.usage.count, local.usage.count + remote.usage.count - base.usage.count)
    : Math.max(local.usage.count, remote.usage.count);
  const tags = base ? mergeSet(base.user.tags, local.user.tags, remote.user.tags) : [...new Set([...local.user.tags, ...remote.user.tags])];

  const merged: Capture = {
    schemaVersion: CAPTURE_SCHEMA_VERSION,
    id: local.id,
    contentHash: file.contentHash,
    createdAt: local.createdAt < remote.createdAt ? local.createdAt : remote.createdAt,
    updatedAt: maxStamp(local.updatedAt, remote.updatedAt) as string,
    media: file.media,
    source,
    context,
    sightings: mergeSightings(local.sightings, remote.sightings),
    user: { tags, favourite, ...(notes !== undefined ? { notes } : {}), ...(notForAi ? { notForAi: true } : {}) },
    usage: { count, ...(lastUsedAt ? { lastUsedAt } : {}), recent: mergeUses(local.usage.recent, remote.usage.recent) },
  };
  if (ai) merged.ai = ai;
  if (made) merged.made = made;
  if (edited) merged.edited = edited;
  if (perceptualHash) merged.perceptualHash = perceptualHash;
  if (pictureText) merged.pictureText = pictureText;
  const added = firstAdded(local.added, remote.added);
  if (added) merged.added = added;
  const tagsAt = maxStamp(local.clock?.tags, remote.clock?.tags);
  if (tagsAt) clock.tags = tagsAt;
  if (Object.keys(clock).length) merged.clock = clock;
  return merged;
}

/** The side whose edit of `field` is later; ties go to the larger value, the same on every browser. */
function later(a: Capture, b: Capture, field: ClockField): Capture {
  const sa = stampOf(a, field);
  const sb = stampOf(b, field);
  if (sa !== sb) return sa > sb ? a : b;
  return canonical(fieldValue(a, field)) >= canonical(fieldValue(b, field)) ? a : b;
}

function maxStamp(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/** Who added it to a pack: the earlier add wins (ties: the smaller id), the same on every device; never dropped. */
function firstAdded(a: Capture["added"], b: Capture["added"]): Capture["added"] {
  if (!a || !b) return a ?? b;
  if (a.at !== b.at) return a.at < b.at ? a : b;
  return a.by <= b.by ? a : b;
}

/** made/edited: a side that has one wins over a side that lost it. */
function presence<T>(field: "made" | "edited" | "pictureText", value: T | undefined, local: Capture, remote: Capture, clock: FieldClock): T | undefined {
  if (value !== undefined) return value;
  const holder = [local, remote].find((c) => c[field] !== undefined);
  if (!holder) return undefined;
  if (holder.clock?.[field]) clock[field] = holder.clock[field];
  return holder[field] as T;
}

/**
 * Notes are a register whose loser is not thrown away: when both sides
 * wrote different text, the later text comes first and the other side's
 * follows it, unless one already contains the other. A note cleared on one
 * side and rewritten on the other keeps the text.
 */
function mergeNotes(base: Capture | undefined, local: Capture, remote: Capture, clock: FieldClock): string | undefined {
  const l = local.user.notes;
  const r = remote.user.notes;
  const b = base?.user.notes;
  const stamp = (c: Capture) => c.clock?.notes;
  const take = (c: Capture) => {
    const s = stamp(c);
    if (s) clock.notes = s;
    return c.user.notes;
  };
  if (l === r) {
    const s = maxStamp(stamp(local), stamp(remote));
    if (s) clock.notes = s;
    return l;
  }
  if (base && l === b) return take(remote);
  if (base && r === b) return take(local);
  // Both wrote something different (or there is no base to tell).
  if (!l) return take(remote);
  if (!r) return take(local);
  const winner = later(local, remote, "notes");
  const loser = winner === local ? remote : local;
  const s = maxStamp(stamp(local), stamp(remote));
  if (s) clock.notes = s;
  const w = winner.user.notes as string;
  const o = loser.user.notes as string;
  if (w.includes(o)) return w;
  if (o.includes(w)) return o;
  // Both appended to the same note: the shared start once, then each side's addition.
  if (b && w.startsWith(b) && o.startsWith(b)) return `${w}\n\n${o.slice(b.length).trim()}`.trim();
  return `${w}\n\n${o}`;
}

/** Keeps what both sides kept, plus whatever either side added. Order: local first. */
export function mergeSet(base: readonly string[], local: readonly string[], remote: readonly string[]): string[] {
  const b = new Set(base);
  const l = new Set(local);
  const r = new Set(remote);
  const out: string[] = [];
  for (const v of [...local, ...remote]) {
    if (out.includes(v)) continue;
    const kept = b.has(v) ? l.has(v) && r.has(v) : true;
    if (kept) out.push(v);
  }
  return out;
}
