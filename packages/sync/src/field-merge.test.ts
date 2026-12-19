import { type Capture, CAPTURE_SCHEMA_VERSION, mergeRecords, readCapture, stampClock } from "@gonnakeepthis/core";
import { addTags, withFavourite, withNotForAi, withNotes, withNsfw } from "@gonnakeepthis/library";
import { describe, expect, it } from "vitest";

const at = (m: number) => new Date(Date.parse("2026-12-01T10:00:00.000Z") + m * 60_000);

const base = (): Capture => ({
  schemaVersion: CAPTURE_SCHEMA_VERSION,
  id: "x",
  contentHash: "a".repeat(64),
  createdAt: at(0).toISOString(),
  updatedAt: at(0).toISOString(),
  media: { mimeType: "image/gif", byteSize: 10, animated: true, stored: "file" },
  source: { site: "reddit", permalink: "https://reddit.com/r/x/1", originalMediaUrl: "https://i.redd.it/1.gif", nsfw: false },
  context: { replies: [] },
  sightings: [],
  user: { tags: [], favourite: false },
  usage: { count: 0, recent: [] },
});

/** An edit as the app makes it: through updateCapture, which stamps the fields it changed. */
const edit = (c: Capture, change: (c: Capture, now: Date) => Capture, now: Date) => stampClock(c, change(c, now), now.getTime());

const recipe = {
  startMs: 0,
  endMs: 1000,
  fps: 10,
  width: 100,
  speed: 1,
  direction: "forward" as const,
  plays: 0,
  colors: 256,
  dither: false,
  captions: [],
  stickers: [],
  format: "gif" as const,
};

describe("field-by-field merge", () => {
  it("keeps a GIF maker recipe and an AI edit when both sides edited other fields", () => {
    // Before schema 12 a two-sided merge rebuilt the record without `made` and `edited`.
    const b: Capture = {
      ...base(),
      made: { recipe, madeAt: at(0).toISOString() },
      edited: { fromIds: [], names: [], mode: "each", marks: [], action: "change-caption", fields: {}, prompt: "p", provider: "gemini", model: "m", params: {}, editedAt: at(0).toISOString() },
    };
    const l = edit(b, (c, now) => addTags(c, ["a"], now), at(1));
    const r = edit(b, (c, now) => withFavourite(c, true, now), at(2));
    for (const m of [mergeRecords(b, l, r), mergeRecords(undefined, l, r)]) {
      expect(m.made).toEqual(b.made);
      expect(m.edited).toEqual(b.edited);
      expect(m.user.tags).toEqual(["a"]);
      expect(m.user.favourite).toBe(true);
    }
  });

  it("carries the person's \"not for AI\" across devices, and its lifting too", () => {
    const b = base();
    const marked = edit(b, (c, now) => withNotForAi(c, true, now), at(1));
    const tagged = edit(b, (c, now) => addTags(c, ["a"], now), at(2));
    for (const m of [mergeRecords(b, marked, tagged), mergeRecords(b, tagged, marked), mergeRecords(undefined, marked, tagged)]) {
      expect(m.user.notForAi).toBe(true);
      expect(m.user.tags).toEqual(["a"]);
      expect(m.clock?.notForAi).toBe(marked.clock?.notForAi);
    }
    // Lifted later on one device: the later word stands, and the field is gone, not false.
    const lifted = edit(marked, (c, now) => withNotForAi(c, false, now), at(3));
    for (const m of [mergeRecords(marked, lifted, marked), mergeRecords(undefined, marked, lifted)]) {
      expect("notForAi" in m.user).toBe(false);
    }
    // An AI reading on another device never lifts it.
    const read = edit(b, (c) => ({ ...c, ai: { intents: [], tags: ["x"], provider: "p", model: "m", promptVersion: "1", enrichedAt: at(4).toISOString() } }), at(4));
    expect(mergeRecords(b, marked, read).user.notForAi).toBe(true);
  });

  it("keeps an NSFW mark set on one side when the other side later rewrote the source for another reason", () => {
    const b = base();
    const marked = edit(b, (c, now) => withNsfw(c, true, now), at(1));
    // A better original found elsewhere: source is restamped later, with the old mark in it.
    const upgraded = edit(b, (c) => ({ ...c, source: { ...c.source, originalMediaUrl: "https://i.redd.it/better.gif" } }), at(2));
    for (const merged of [mergeRecords(b, marked, upgraded), mergeRecords(b, upgraded, marked)]) {
      expect(merged.source.nsfw).toBe(true);
      expect(merged.source.originalMediaUrl).toBe("https://i.redd.it/better.gif");
    }
    // And a mark taken off stays off.
    const markedBase = marked;
    const unmarked = edit(markedBase, (c, now) => withNsfw(c, false, now), at(3));
    const upgraded2 = edit(markedBase, (c) => ({ ...c, source: { ...c.source, originalMediaUrl: "https://i.redd.it/best.gif" } }), at(4));
    expect(mergeRecords(markedBase, unmarked, upgraded2).source.nsfw).toBe(false);
  });

  it("decides each field by its own edit time, not the record's", () => {
    // AI tagging ran on a at 1, then the user tagged there at 3; b ran it again at 2. b's AI labels are the later ones.
    const ai = (by: string, m: number) => ({ intents: [], tags: [by], provider: by, model: "m", promptVersion: "1", enrichedAt: at(m).toISOString() });
    const b = base();
    const l = edit(edit(b, (c, now) => ({ ...c, ai: ai("a", 1), updatedAt: now.toISOString() }), at(1)), (c, now) => addTags(c, ["late"], now), at(3));
    const r = edit(b, (c, now) => ({ ...c, ai: ai("b", 2), updatedAt: now.toISOString() }), at(2));
    for (const m of [mergeRecords(b, l, r), mergeRecords(b, r, l), mergeRecords(undefined, l, r)]) {
      expect(m.ai?.provider).toBe("b");
      expect(m.user.tags).toEqual(["late"]);
    }
  });

  it("keeps the words read off the picture through a merge with an older copy, and a newer reading wins", () => {
    const b = base();
    const read = (text: string, reader: string) => (c: Capture, now: Date) => ({ ...c, pictureText: { text, reader }, updatedAt: now.toISOString() });
    // Read here at 1; the other browser only favourited at 2.
    const l = edit(b, read("DEPLOY ON FRIDAY", "r1"), at(1));
    const r = edit(b, (c, now) => withFavourite(c, true, now), at(2));
    for (const m of [mergeRecords(b, l, r), mergeRecords(b, r, l), mergeRecords(undefined, l, r)]) {
      expect(m.pictureText).toEqual({ text: "DEPLOY ON FRIDAY", reader: "r1" });
      expect(m.user.favourite).toBe(true);
    }
    // A better reader read it again elsewhere, later.
    const again = edit(l, read("DEPLOY ON FRIDAY WHAT COULD GO WRONG", "r2"), at(3));
    for (const m of [mergeRecords(l, l, again), mergeRecords(undefined, again, l)]) expect(m.pictureText?.reader).toBe("r2");
    expect(readCapture(JSON.parse(JSON.stringify(again)))).toMatchObject({ ok: true });
  });

  it("orders an edit after the one it replaced, even on a browser whose clock is an hour behind", () => {
    const seen = edit(base(), (c, now) => withFavourite(c, true, now), at(60));
    // The slow browser synced `seen`, then edits at its own wall time, an hour earlier.
    const slow = edit(seen, (c, now) => withFavourite(c, false, now), at(0));
    expect(slow.clock?.favourite && slow.clock.favourite > (seen.clock?.favourite ?? "")).toBe(true);
    // No base (a lost sync base, an import): the stamps alone pick the right one.
    expect(mergeRecords(undefined, seen, slow).user.favourite).toBe(false);
    expect(mergeRecords(undefined, slow, seen).user.favourite).toBe(false);
  });

  it("keeps both texts when two browsers rewrote the same note", () => {
    const b = edit(base(), (c, now) => withNotes(c, "shared", now), at(0));
    const l = edit(b, (c, now) => withNotes(c, "from laptop", now), at(1));
    const r = edit(b, (c, now) => withNotes(c, "from desktop", now), at(2));
    expect(mergeRecords(b, l, r).user.notes).toBe("from desktop\n\nfrom laptop");
    expect(mergeRecords(b, r, l).user.notes).toBe("from desktop\n\nfrom laptop");
  });

  it("keeps both additions once when two browsers added to the same note", () => {
    const b = edit(base(), (c, now) => withNotes(c, "use for: deadlines", now), at(0));
    const l = edit(b, (c, now) => withNotes(c, "use for: deadlines\nalso mondays", now), at(1));
    const r = edit(b, (c, now) => withNotes(c, "use for: deadlines\nand standups", now), at(2));
    expect(mergeRecords(b, l, r).user.notes).toBe("use for: deadlines\nand standups\n\nalso mondays");
  });

  it("keeps the text when one browser cleared a note the other rewrote", () => {
    const b = edit(base(), (c, now) => withNotes(c, "old", now), at(0));
    const l = edit(b, (c, now) => withNotes(c, "", now), at(2));
    const r = edit(b, (c, now) => withNotes(c, "new", now), at(1));
    expect(mergeRecords(b, l, r).user.notes).toBe("new");
  });

  it("still clears a note when only one browser touched it", () => {
    const b = edit(base(), (c, now) => withNotes(c, "old", now), at(0));
    const l = edit(b, (c, now) => withNotes(c, "", now), at(2));
    const r = edit(b, (c, now) => addTags(c, ["t"], now), at(3));
    const m = mergeRecords(b, l, r);
    expect(m.user.notes).toBeUndefined();
    expect(m.user.tags).toEqual(["t"]);
  });

  it("merges records from before schema 12 (no clock) like before: one-sided changes win, both-sided by record time", () => {
    const raw = { ...base(), schemaVersion: 11 } as Record<string, unknown>;
    const read = readCapture(raw);
    if (!read.ok) throw new Error("unreadable");
    const old = read.capture;
    expect(old.clock).toBeUndefined();
    const l = { ...withFavourite(old, true, at(5)) };
    const r = { ...addTags(old, ["t"], at(1)) };
    const m = mergeRecords(old, l, r);
    expect(m.user.favourite).toBe(true);
    expect(m.user.tags).toEqual(["t"]);
    expect(m.schemaVersion).toBe(CAPTURE_SCHEMA_VERSION);
  });

  it("an edit stamps only the fields it changed", () => {
    const c = edit(base(), (x, now) => withFavourite(addTags(x, ["t"], now), true, now), at(1));
    expect(Object.keys(c.clock ?? {}).sort()).toEqual(["favourite", "tags"]);
    expect(c.clock?.tags).toBe(at(1).toISOString());
    expect(c.clock?.favourite).toBe(at(1).toISOString());
    const again = stampClock(c, { ...c }, at(2).getTime());
    expect(again).toEqual(c);
  });
});

describe("who added it to a pack (schema 18)", () => {
  const ana = { by: "user-ana", at: "2026-12-01T10:00:00.000Z" };
  const bo = { by: "user-bo", at: "2026-12-01T11:00:00.000Z" };
  it("keeps the first add, whichever side it is on, and never drops it", () => {
    const b = base();
    expect(mergeRecords(b, { ...b, added: ana }, { ...b, added: bo }).added).toEqual(ana);
    expect(mergeRecords(b, { ...b, added: bo }, { ...b, added: ana }).added).toEqual(ana);
    expect(mergeRecords(b, b, { ...b, added: bo }).added).toEqual(bo);
    expect(mergeRecords(b, { ...b, added: ana }, b).added).toEqual(ana);
    expect(mergeRecords(b, b, b).added).toBeUndefined();
  });
  it("breaks a tie the same way on every device", () => {
    const b = base();
    const same = { ...bo, at: ana.at };
    expect(mergeRecords(b, { ...b, added: same }, { ...b, added: ana }).added).toEqual(ana);
    expect(mergeRecords(b, { ...b, added: ana }, { ...b, added: same }).added).toEqual(ana);
  });
});
