import type { Capture, StorageProvider } from "@gonnakeepthis/core";
import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { variantGroups, variantsOf } from "./variants";
import {
  addTags,
  deleteCaptureAndFile,
  exportLibrary,
  exportPack,
  importLibrary,
  foldTerm,
  LibraryIndex,
  mergeCaptures,
  normalizeTag,
  parseTags,
  removeTag,
  seedLibrary,
  tagCounts,
  topSections,
  withUse,
} from "./index";

const store = (): LocalStorageProvider =>
  new LocalStorageProvider({ name: "lib", indexedDB: new IDBFactory(), IDBKeyRange });

// Unique bytes per item; the PNG signature lets the pipeline sniff the type.
const render = async (_: unknown, i: number) =>
  new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i, i + 1, i + 2])]);

const NOW = Date.parse("2026-11-27T10:00:00.000Z");
const seeded = async (s: StorageProvider = store()) => ({ s, captures: await seedLibrary(s, render, undefined, NOW) });

describe("tags", () => {
  it("normalises and parses", () => {
    expect(normalizeTag("  Smug   Agreement ")).toBe("smug agreement");
    expect(parseTags("a, B ,, a,c d")).toEqual(["a", "b", "c d"]);
  });

  it("adds without duplicates, removes and counts", async () => {
    const { captures } = await seeded();
    const first = captures[0]!;
    const tagged = addTags(first, ["Sarcasm", "new one"]);
    expect(tagged.user.tags).toEqual(["disbelief", "sarcasm", "new one"]);
    expect(tagged.updatedAt).not.toBe(first.updatedAt);
    expect(removeTag(tagged, "SARCASM").user.tags).toEqual(["disbelief", "new one"]);
    expect(tagCounts([tagged, first])[0]).toEqual(["disbelief", 2]);
  });
});

describe("LibraryIndex", () => {
  it("finds by tag, title, subreddit and context, with prefixes", async () => {
    const { captures } = await seeded();
    const index = new LibraryIndex(captures);
    const labels = (text: string) => index.search({ text }).map((c) => c.context.postTitle);
    expect(labels("disbel")[0]).toBe("My cat thinks she runs the house");
    expect(labels("friday")).toEqual(["Deploying on a Friday"]);
    expect(labels("programmerhumor")).toEqual(["Deploying on a Friday"]);
    expect(labels("replied-all")).toEqual(["What's the dumbest thing you've done at work?"]);
    expect(labels("escalated quickly")).toEqual(["Neighbour dispute over a hedge"]);
    expect(labels("zzzz")).toEqual([]);
  });

  it("tolerates typos in longer words", async () => {
    const { captures } = await seeded();
    expect(new LibraryIndex(captures).search({ text: "celebraton" })).toHaveLength(1);
  });

  it("finds names typed without diacritics, and the other way round", async () => {
    const { captures } = await seeded();
    const [first] = captures;
    const named = { ...first!, context: { ...first!.context, replies: ["Nea Nicu Ceaușescu cu bâta"] } };
    const index = new LibraryIndex([named, ...captures.slice(1)]);
    expect(index.search({ text: "ceausescu bata" }).map((c) => c.id)).toEqual([named.id]);
    expect(index.search({ text: "CEAUȘESCU" }).map((c) => c.id)).toEqual([named.id]);
  });

  it("finds a picture by the words written on it, typed as remembered", async () => {
    const { captures } = await seeded();
    const [first] = captures;
    const read = { ...first!, pictureText: { text: "CÂND VINE CEAUȘESCU\nLA INSPECȚIE", reader: "test" } };
    const index = new LibraryIndex([read, ...captures.slice(1)]);
    expect(index.search({ text: "ceausescu" }).map((c) => c.id)).toEqual([read.id]);
    expect(index.search({ text: "inspectie" }).map((c) => c.id)).toEqual([read.id]);
    // Read again by a newer reader: the index follows the record.
    index.upsert({ ...read, pictureText: { text: "WENN DIE BAHN PÜNKTLICH IST", reader: "test-2" } });
    expect(index.search({ text: "ceausescu", strict: true })).toEqual([]);
    expect(index.search({ text: "bahn punktlich" }).map((c) => c.id)).toEqual([read.id]);
  });

  it("finds a picture by what the person typed before picking it, and by what they answered with it", async () => {
    const { captures } = await seeded();
    const [first] = captures;
    const used = withUse(first!, new Date(NOW), { site: "reddit", replyTo: "who approved this deploy", query: "  palpatine   do it " });
    expect(used.usage.recent.at(-1)?.query).toBe("palpatine do it");
    expect(withUse(first!, new Date(NOW), { query: "   " }).usage.recent.at(-1)).not.toHaveProperty("query");
    const index = new LibraryIndex([first!, ...captures.slice(1)]);
    expect(index.search({ text: "palpatine", strict: true })).toEqual([]);
    index.upsert(used);
    expect(index.search({ text: "palpatine" }).map((c) => c.id)).toEqual([used.id]);
    expect(index.search({ text: "deploy", strict: true }).map((c) => c.id)).toContain(used.id);
  });

  it("filters by tags and favourites and sorts browsing", async () => {
    const { captures } = await seeded();
    const index = new LibraryIndex(captures);
    expect(index.search({ tags: ["Confusion"] })).toHaveLength(1);
    expect(index.search({ favouritesOnly: true })).toHaveLength(2);
    expect(index.search()[0]?.id).toBe(captures[0]?.id);
    expect(index.search({ sort: "most-used" })[0]?.context.postTitle).toBe("Deploying on a Friday");
  });

  it("orders by room taken, for making room", async () => {
    const { captures } = await seeded();
    const sized = captures.map((c, i) => ({ ...c, media: { ...c.media, byteSize: (i === 2 ? 9 : 1) * 1000 + i } }));
    const found = new LibraryIndex(sized).search({ sort: "biggest" });
    expect(found[0]?.id).toBe(sized[2]?.id);
    expect(found.map((c) => c.media.byteSize)).toEqual([...found.map((c) => c.media.byteSize)].sort((x, y) => y - x));
  });

  it("filters by format and site", async () => {
    const { captures } = await seeded();
    const [a, b, c] = captures as [Capture, Capture, Capture];
    const index = new LibraryIndex([
      { ...a, media: { ...a.media, mimeType: "image/gif", animated: true } },
      { ...b, media: { ...b.media, mimeType: "video/mp4" }, source: { ...b.source, site: "bluesky" } },
      c,
    ]);
    expect(index.search({ format: "gif" }).map((x) => x.id)).toEqual([a.id]);
    expect(index.search({ format: "video" }).map((x) => x.id)).toEqual([b.id]);
    expect(index.search({ format: "picture" }).map((x) => x.id)).toEqual([c.id]);
    expect(index.search({ site: "bluesky" }).map((x) => x.id)).toEqual([b.id]);
    expect(index.search({ site: "bluesky", format: "gif" })).toEqual([]);
  });

  it("ranks the picker's order by uses and how recent they are", async () => {
    const { captures } = await seeded();
    const now = new Date(NOW);
    const ago = (days: number) => new Date(NOW - days * 864e5).toISOString();
    const [a, b, c] = captures as [Capture, Capture, Capture];
    const index = new LibraryIndex([
      { ...a, user: { ...a.user, favourite: false }, usage: { count: 3, lastUsedAt: ago(40), recent: [] } },
      { ...b, usage: { count: 3, lastUsedAt: ago(0.1), recent: [] } },
      { ...c, usage: { count: 0, recent: [] } },
    ]);
    expect(index.search({ sort: "frecent", now }).map((x) => x.id)).toEqual([b.id, a.id, c.id]);
  });

  it("orders newest first until something is used, then recent, go-tos, just kept, everything else", async () => {
    const { captures } = await seeded();
    const ago = (days: number) => new Date(NOW - days * 864e5).toISOString();
    const at = (c: Capture, createdDays: number, usedDays: number[] = []): Capture => ({
      ...c,
      createdAt: ago(createdDays),
      user: { ...c.user, favourite: false },
      usage: {
        count: usedDays.length,
        ...(usedDays.length ? { lastUsedAt: ago(Math.min(...usedDays)) } : {}),
        recent: [...usedDays].sort((x, y) => y - x).map((d) => ({ at: ago(d) })),
      },
    });
    const [a, b, c, d, e, f] = captures as [Capture, Capture, Capture, Capture, Capture, Capture];
    const fresh = [at(a, 0.5), at(b, 10), at(c, 20), at(d, 30), at(e, 40)];
    // Nothing used: one plain section, newest first.
    expect(topSections(fresh, NOW).map((s) => s.id)).toEqual(["rest"]);
    expect(new LibraryIndex(fresh).search({ sort: "top", now: new Date(NOW) }).map((x) => x.id)).toEqual([a.id, b.id, c.id, d.id, e.id]);

    // e sent an hour ago; d six times last month; c twice; f once, long ago; a kept today, never used.
    const lived = [at(a, 0.5), at(b, 10), at(c, 20, [15, 16]), at(d, 50, [20, 22, 25, 28, 30, 33]), at(e, 40, [0.04]), at(f, 400, [300])];
    const sections = (sizes = {}) => topSections(lived, NOW, sizes).map((s) => [s.id, s.items.map((x) => x.id)]);
    // Recent is the last week only; six uses last month outrank two a fortnight ago.
    expect(sections()).toEqual([
      ["recent", [e.id]],
      ["go-to", [d.id, c.id, f.id]],
      ["new", [a.id]],
      ["rest", [b.id]],
    ]);
    expect(topSections(lived, NOW, { recent: 1, goTos: 1 })[1]).toMatchObject({ id: "go-to", more: 2 });
    expect(new LibraryIndex(lived).search({ sort: "last-used" }).map((x) => x.id)).toEqual([e.id, c.id, d.id, f.id, a.id, b.id]);
    // Two days later a is no longer "just kept".
    expect(topSections(lived, NOW + 2 * 864e5).map((s) => s.id)).toEqual(["recent", "go-to", "rest"]);
  });

  it("finds AI intents and tags as you type, weighted by use", async () => {
    const { captures } = await seeded();
    const ai = (tags: string[]) => ({ intents: ["disbelief"], tags, provider: "mock", model: "m", promptVersion: "tag-v1", enrichedAt: new Date(NOW).toISOString() });
    const [x, y] = [captures[3]!, captures[5]!];
    const index = new LibraryIndex([
      { ...x, ai: ai(["octopus"]), usage: { count: 0, recent: [] } },
      { ...y, ai: ai(["hedge"]), usage: { count: 9, lastUsedAt: new Date(NOW).toISOString(), recent: [] } },
    ]);
    expect(index.search({ text: "disbel", sort: "frecent", now: new Date(NOW) }).map((c) => c.id)).toEqual([y.id, x.id]);
    expect(index.search({ text: "octo", sort: "frecent" }).map((c) => c.id)).toEqual([x.id]);
  });

  it("reflects updates and removals", async () => {
    const { captures } = await seeded();
    const index = new LibraryIndex(captures);
    index.upsert(addTags(captures[3]!, ["octopus"]));
    expect(index.search({ text: "octopus" })).toHaveLength(1);
    index.remove(captures[3]!.id);
    expect(index.search({ text: "octopus" })).toHaveLength(0);
    expect(index.size).toBe(captures.length - 1);
  });
});

describe("delete", () => {
  it("removes the record and its file", async () => {
    const { s, captures } = await seeded();
    const c = captures[0]!;
    await deleteCaptureAndFile(s, c.id);
    expect(await s.getCapture(c.id)).toBeUndefined();
    expect(await s.getFile(c.contentHash)).toBeUndefined();
    expect(await s.listCaptures()).toHaveLength(captures.length - 1);
  });

  it("puts the record and its file in the bin first, and deletes nothing when the bin refuses", async () => {
    const { s, captures } = await seeded();
    const c = captures[0]!;
    const rows: Array<{ id: string; record: unknown; file?: Blob; reason: string }> = [];
    await deleteCaptureAndFile(s, c.id, undefined, { trash: { put: async (r) => void rows.push(r) }, reason: "here" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: c.id, record: { id: c.id }, reason: "here" });
    expect(rows[0]!.file).toBeInstanceOf(Blob);
    const d = captures[1]!;
    await expect(deleteCaptureAndFile(s, d.id, undefined, { trash: { put: () => Promise.reject(new Error("full")) }, reason: "here" })).rejects.toThrow("full");
    expect(await s.getCapture(d.id)).toBeDefined();
    expect(await s.getFile(d.contentHash)).toBeDefined();
  });
});

describe("export and import", () => {
  it("exports a folder of files plus library.json", async () => {
    const { s, captures } = await seeded();
    const { zip, missingFiles } = await exportLibrary(s, new Date(NOW));
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(missingFiles).toEqual([]);
    expect(Object.keys(entries).filter((k) => k.startsWith("files/"))).toHaveLength(captures.length);
    expect(Object.keys(entries)).toContain(`files/${captures[0]!.contentHash}.png`);
    const manifest = JSON.parse(strFromU8(entries["library.json"]!));
    expect(manifest.format).toBe("gonnakeepthis-library");
    expect(manifest.captures).toHaveLength(captures.length);
  });

  it("never carries who added a picture to a pack into a file or another library", async () => {
    const { s, captures } = await seeded();
    const c = captures[0]!;
    await s.putCapture({ ...c, added: { by: "user-ana", at: c.createdAt } });
    const { zip } = await exportLibrary(s);
    expect(strFromU8(unzipSync(new Uint8Array(await zip.arrayBuffer()))["library.json"]!)).not.toContain("user-ana");
    // A zip that does carry one (made by hand, or by another build) loses it on the way in.
    const target = store();
    const manifest = { format: "gonnakeepthis-library", version: 1, exportedAt: new Date(NOW).toISOString(), captures: [{ ...c, added: { by: "user-ana", at: c.createdAt } }] };
    const { zipSync, strToU8 } = await import("fflate");
    await importLibrary(target, zipSync({ "library.json": strToU8(JSON.stringify(manifest)) }));
    expect((await target.getCapture(c.id))?.added).toBeUndefined();
  });

  it("round-trips into an empty library", async () => {
    const { s, captures } = await seeded();
    const { zip } = await exportLibrary(s);
    const target = store();
    const result = await importLibrary(target, zip);
    expect(result).toEqual({ added: captures.length, merged: 0, errors: [] });
    const back = await target.getCapture(captures[1]!.id);
    expect(back).toEqual(captures[1]);
    expect((await target.getFile(captures[1]!.contentHash))?.size).toBe(11);
  });

  it("shares a chosen set as a pack, without anything personal", async () => {
    const { s, captures } = await seeded();
    const [a, b] = captures;
    await s.putCapture(withUse({ ...a!, user: { ...a!.user, notes: "for my boss", favourite: true } }, new Date(NOW), { site: "reddit", replyTo: "private chat" }));
    const { zip, captures: count } = await exportPack(s, [a!.id, b!.id], { name: "Office Sarcasm", license: "CC0-1.0" });
    expect(count).toBe(2);
    const manifest = JSON.parse(strFromU8(unzipSync(new Uint8Array(await zip.arrayBuffer()))["library.json"]!));
    expect(manifest.pack).toEqual({ name: "Office Sarcasm", license: "CC0-1.0" });
    expect(JSON.stringify(manifest)).not.toMatch(/for my boss|private chat/);
    expect(manifest.captures[0].usage).toEqual({ count: 0, recent: [] });

    // A friend with one of the two already: that one only gains tags, the other is new under a fresh id.
    const friend = store();
    await friend.putFile(b!.contentHash, (await s.getFile(b!.contentHash))!);
    await friend.putCapture({ ...b!, id: "friends-own", user: { tags: ["mine"], favourite: true } });
    const result = await importLibrary(friend, zip);
    expect(result).toMatchObject({ added: 1, merged: 1, errors: [], pack: { name: "Office Sarcasm" } });
    const theirs = await friend.getCapture("friends-own");
    expect(theirs?.user).toMatchObject({ favourite: true, tags: expect.arrayContaining(["mine", "pack: office sarcasm"]) });
    const added = (await friend.listCaptures()).find((c) => c.contentHash === a!.contentHash)!;
    expect(added.id).not.toBe(a!.id);
    expect(added.user).toEqual({ tags: expect.arrayContaining(["pack: office sarcasm"]), favourite: false });
    expect(added.usage.count).toBe(0);
    // Importing it again changes nothing.
    expect(await importLibrary(friend, zip)).toMatchObject({ added: 0, merged: 2 });
  });

  it("merges into an existing library instead of overwriting", async () => {
    const { s, captures } = await seeded();
    const { zip } = await exportLibrary(s);
    const first = captures[0]!;
    const edited = addTags(first, ["local only"], new Date(NOW + 1000));
    await s.putCapture(edited);
    const result = await importLibrary(s, zip);
    expect(result.merged).toBe(captures.length);
    expect(result.added).toBe(0);
    expect((await s.getCapture(first.id))?.user.tags).toEqual(["disbelief", "sarcasm", "local only"]);
  });

  it("reports bad records and tampered files without aborting", async () => {
    const { s, captures } = await seeded();
    const { zip } = await exportLibrary(s);
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    const manifest = JSON.parse(strFromU8(entries["library.json"]!));
    manifest.captures.push({ nope: true });
    entries[`files/${captures[0]!.contentHash}.png`] = new Uint8Array([1, 2, 3]);
    const { zipSync, strToU8 } = await import("fflate");
    entries["library.json"] = strToU8(JSON.stringify(manifest));
    const result = await importLibrary(store(), zipSync(entries));
    expect(result.added).toBe(captures.length - 1);
    expect(result.errors).toHaveLength(2);
  });

  it("rejects something that is not an export", async () => {
    await expect(importLibrary(store(), new Uint8Array([1, 2, 3]))).rejects.toThrow("Not a zip");
  });
});

describe("mergeCaptures", () => {
  it("unions tags, keeps the newer edit and the higher use count", async () => {
    const { captures } = await seeded();
    const base = captures[0]!;
    const a = withUse(addTags(base, ["x"], new Date(NOW + 1)), new Date(NOW + 1));
    const b = { ...addTags(base, ["y"], new Date(NOW + 2)), user: { ...addTags(base, ["y"]).user, favourite: false } };
    const merged = mergeCaptures(a, b);
    expect(merged.user.tags.sort()).toEqual(["disbelief", "sarcasm", "x", "y"]);
    expect(merged.user.favourite).toBe(false);
    expect(merged.usage.count).toBe(base.usage.count + 1);
  });
});

describe("variantGroups", () => {
  const withHash = (id: string, perceptualHash?: string) =>
    ({ id, ...(perceptualHash ? { perceptualHash } : {}) }) as unknown as Capture;

  it("links near hashes transitively and ignores far or missing ones", () => {
    const groups = variantGroups([
      withHash("a", "ffffffffffffffff"),
      withHash("b", "fffffffffffffff0"), // 4 bits from a
      withHash("c", "ffffffffffff00f0"), // 12 from a, 8 from b
      withHash("d", "0000000000000000"),
      withHash("e"),
    ]);
    expect(groups.get("a")?.sort()).toEqual(["b", "c"]);
    expect(groups.get("c")?.sort()).toEqual(["a", "b"]);
    expect(groups.has("d")).toBe(false);
    expect(groups.has("e")).toBe(false);
  });

  it("variantsOf finds the same group for one item", () => {
    const items = [
      withHash("a", "ffffffffffffffff"),
      withHash("b", "fffffffffffffff0"),
      withHash("c", "ffffffffffff00f0"),
      withHash("d", "0000000000000000"),
      withHash("e"),
    ];
    const groups = variantGroups(items);
    for (const item of items) {
      expect(variantsOf(item, items).map((c) => c.id).sort()).toEqual(groups.get(item.id)?.sort() ?? []);
    }
  });

  it("groups 5,000 items quickly", () => {
    let seed = 7;
    const rand32 = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0), seed);
    const hex = () => rand32().toString(16).padStart(8, "0");
    const items = Array.from({ length: 5000 }, (_, i) => withHash(`i${i}`, hex() + hex()));
    // Two exact variants hidden in the noise.
    items.push(withHash("x", items[10]!.perceptualHash!.slice(0, 15) + "0"));
    const started = performance.now();
    const groups = variantGroups(items);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(groups.get("x")).toContain("i10");
  });
});

describe("variants and text on the picture", () => {
  const item = (id: string, perceptualHash: string, imageText?: string) =>
    ({ id, perceptualHash, context: {}, ...(imageText ? { ai: { imageText } } : {}) }) as unknown as Capture;

  it("keeps one template with two captions apart", () => {
    const items = [item("a", "ffffffffffffffff", "THIS IS FINE"), item("b", "fffffffffffffff0", "SURE JAN")];
    expect(variantGroups(items).size).toBe(0);
    expect(variantsOf(items[0]!, items)).toEqual([]);
  });

  it("still groups reposts with the same caption, or with no known text", () => {
    const items = [item("a", "ffffffffffffffff", "This is fine."), item("b", "fffffffffffffff0", "this is fine"), item("c", "ffffffffffffff0f")];
    expect(variantGroups(items).get("a")?.sort()).toEqual(["b", "c"]);
  });
});

describe("loose search", () => {
  it("finds a typo and a plain mood word when nothing matches exactly", () => {
    const base = (id: string, tags: string[]) =>
      ({
        id,
        createdAt: "2026-11-20T00:00:00Z",
        source: { site: "reddit", community: "funny" },
        context: { postTitle: "" , replies: [] },
        sightings: [],
        user: { tags, favourite: false },
        usage: { count: 0 },
        media: { mimeType: "image/png" },
      }) as unknown as Capture;
    const index = new LibraryIndex([base("a", ["celebration"]), base("b", ["fine"]), base("c", ["lost one of nine lives"])]);
    expect(index.search({ text: "happy" }).map((c) => c.id)).toEqual(["a"]);
    expect(index.lastWasLoose).toBe(true);
    expect(index.search({ text: "fien" }).map((c) => c.id)).toEqual(["b"]);
    expect(index.search({ text: "fine" }).map((c) => c.id)).toEqual(["b"]);
    expect(index.lastWasLoose).toBe(false);
    // One letter off a four-letter word is another word, not a typo: only an exact "nine" finds the cat.
    expect(index.search({ text: "nine" }).map((c) => c.id)).toEqual(["c"]);
    expect(index.search({ text: "happy", strict: true })).toEqual([]);
  });
});

describe("searching by a pasted link and by letters of their own", () => {
  const item = (id: string, permalink: string, title = "") =>
    ({
      id,
      createdAt: "2026-11-20T00:00:00Z",
      source: { site: "reddit", community: "reactiongifs", permalink, originalMediaUrl: `https://i.redd.it/${id}.gif` },
      context: { postTitle: title, replies: [] },
      sightings: [],
      user: { tags: [], favourite: false },
      usage: { count: 0 },
      media: { mimeType: "image/gif" },
    }) as unknown as Capture;

  it("a pasted link finds the pictures kept from that page or under it, and nothing else", () => {
    const index = new LibraryIndex([
      item("a", "https://www.reddit.com/r/reactiongifs/comments/abc/when_it_works/"),
      item("b", "https://www.reddit.com/r/reactiongifs/comments/abc/when_it_works/c1/"),
      item("c", "https://www.reddit.com/r/reactiongifs/comments/xyz/other/", "reddit com www"),
    ]);
    expect(index.search({ text: "https://old.reddit.com/r/reactiongifs/comments/abc/when_it_works/?utm=x" }).map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(index.search({ text: "https://www.reddit.com/r/reactiongifs/comments/abc/when_it_works/c1" }).map((c) => c.id)).toEqual(["b"]);
    expect(index.search({ text: "https://i.redd.it/c.gif" }).map((c) => c.id)).toEqual(["c"]);
    expect(index.search({ text: "https://www.reddit.com/r/reactiongifs/comments/nope/" })).toEqual([]);
    expect(index.lastWasLoose).toBe(false);
    // The query that names the page stays; sharing parameters go.
    const videos = new LibraryIndex([item("v1", "https://www.youtube.com/watch?v=AAA"), item("v2", "https://www.youtube.com/watch?v=BBB")]);
    expect(videos.search({ text: "https://youtube.com/watch?v=AAA&si=xyz" }).map((c) => c.id)).toEqual(["v1"]);
  });

  it("folds letters NFD leaves whole", () => {
    expect(foldTerm("Łódź Straße Øresund Æon")).toBe("lodz strasse oresund aeon");
    const index = new LibraryIndex([item("a", "https://reddit.com/r/x/comments/1/a/", "Łódź at night")]);
    expect(index.search({ text: "lodz" }).map((c) => c.id)).toEqual(["a"]);
  });
});
