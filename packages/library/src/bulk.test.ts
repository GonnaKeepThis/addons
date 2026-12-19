import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { sniffMimeType } from "@gonnakeepthis/core";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { folderOf, importFiles, tagsFromPath, telegramCaptions, wordsFromName } from "./bulk";
import { exportLibrary } from "./portable";
import { deleteCaptureAndFile } from "./edit";
import { removedInMemory } from "./removed";

const png = (n: number) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, n, n])]);
const gif = (n: number) => new Blob([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, n, 0, 1, 0, 0, 0])]);
const webm = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])]);
const ftyp = (major: string, ...compatible: string[]) =>
  new Uint8Array([0, 0, 0, 16 + 4 * compatible.length, ...strToU8("ftyp"), ...strToU8(major), 0, 0, 0, 0, ...compatible.flatMap((c) => [...strToU8(c)])]);

describe("bulk import helpers", () => {
  it("turns folders into tags, minus the picked folder and generic names", () => {
    expect(tagsFromPath("memes/Facepalm/work_stuff/x.gif")).toEqual(["facepalm", "work stuff"]);
    expect(tagsFromPath("Downloads/Pictures/2024/x.gif")).toEqual([]);
    expect(tagsFromPath("ChatExport_2026-11-27/photos/x.jpg")).toEqual([]);
    expect(tagsFromPath("x.gif")).toEqual([]);
    expect(folderOf("memes/yes/ok/x.gif")).toBe("yes/ok");
    expect(folderOf("memes/x.gif")).toBeUndefined();
  });

  it("keeps words from file names, not camera names or hashes", () => {
    expect(wordsFromName("a/this-is-fine_dog.gif")).toBe("this is fine dog");
    expect(wordsFromName("SideEyeChloe.mp4")).toBe("Side Eye Chloe");
    expect(wordsFromName("IMG_1234.JPG")).toBeUndefined();
    expect(wordsFromName("photo_12@27-11-2026_10-00-00.jpg")).toBeUndefined();
    expect(wordsFromName("3f9a8c7d6e5b4a39.gif")).toBeUndefined();
    expect(wordsFromName("giphy (3).gif")).toBeUndefined();
    expect(wordsFromName("ok (2).gif")).toBeUndefined();
  });

  it("reads captions from a Telegram Desktop export", () => {
    const json = {
      name: "Saved Messages",
      messages: [
        { id: 1, type: "message", from: "Flo", text: "when prod is down on friday", photo: "photos/photo_1@x.jpg" },
        { id: 2, type: "message", text: ["look ", { type: "bold", text: "at this" }], file: "video_files/clip.mp4", media_type: "animation" },
        { id: 3, type: "message", text: "", file: "(File not included. Change data exporting settings to download.)" },
      ],
    };
    const map = telegramCaptions("ChatExport_2026/result.json", json);
    expect(map.get("ChatExport_2026/photos/photo_1@x.jpg")).toEqual({ caption: "when prod is down on friday", author: "Flo" });
    expect(map.get("ChatExport_2026/video_files/clip.mp4")).toEqual({ caption: "look at this" });
    expect(map.size).toBe(2);
  });

  it("tells HEIC photos from MP4 videos and AVIF", () => {
    expect(sniffMimeType(ftyp("heic", "mif1", "heic"))).toBe("image/heic");
    expect(sniffMimeType(ftyp("mif1", "mif1", "avif"))).toBe("image/avif");
    expect(sniffMimeType(ftyp("isom", "isom", "mp42"))).toBe("video/mp4");
  });
});

describe("importFiles", () => {
  it("imports a folder: dedupes, tags from folders, skips what is not media", async () => {
    const storage = new MemoryStorage();
    const progress: number[] = [];
    const result = await importFiles(
      storage,
      [
        { path: "pile/yes/this-is-fine.gif", file: gif(1) },
        { path: "pile/no/this-is-fine-copy.gif", file: gif(1) },
        { path: "pile/yes/IMG_0001.png", file: png(2) },
        { path: "pile/clip.webm", file: webm },
        { path: "pile/notes.txt", file: new Blob(["hello"]) },
        { path: "pile/.DS_Store", file: new Blob(["x"]) },
        { path: "pile/phone/IMG_9.HEIC", file: new Blob([ftyp("heic", "heic")]) },
      ],
      { onProgress: (p) => progress.push(p.done) },
    );
    expect(result).toMatchObject({ total: 6, done: 6, added: 3, duplicates: 1, skipped: 2, failed: 0, cancelled: false });
    expect(result.notes.join("\n")).toMatch(/notes\.txt: not a picture or video/);
    expect(result.notes.join("\n")).toMatch(/HEIC/);
    expect(progress.at(-1)).toBe(6);

    const all = await storage.listCaptures();
    const fine = all.find((c) => c.media.mimeType === "image/gif")!;
    expect(fine.source).toMatchObject({ site: "import", permalink: "file:///pile/yes/this-is-fine.gif", community: "yes" });
    expect(fine.context.mediaText).toBe("this is fine");
    // The copy in another folder adds that folder's tag.
    expect(fine.user.tags.sort()).toEqual(["no", "yes"]);
    expect(fine.sightings).toHaveLength(1);
    const video = all.find((c) => c.media.mimeType === "video/webm")!;
    expect(video.user.tags).toEqual([]);

    // Twice is harmless.
    const again = await importFiles(storage, [{ path: "pile/yes/this-is-fine.gif", file: gif(1) }]);
    expect(again).toMatchObject({ added: 0, duplicates: 1 });
    expect(await storage.listCaptures()).toHaveLength(3);
  });

  it("keeps the copy listed first, however long each file takes to read", async () => {
    // The first copy reads slowest; it must still be the one kept.
    class SlowBlob extends Blob {
      override async arrayBuffer() {
        await new Promise((r) => setTimeout(r, 30));
        return super.arrayBuffer();
      }
    }
    const slow = (blob: Blob) => new SlowBlob([blob]);
    const storage = new MemoryStorage();
    const result = await importFiles(storage, [
      { path: "pile/first/same.gif", file: slow(gif(3)) },
      { path: "pile/notes.txt", file: new Blob(["skipped fast"]) },
      { path: "pile/second/same.gif", file: gif(3) },
    ]);
    expect(result).toMatchObject({ added: 1, duplicates: 1, skipped: 1 });
    const [kept] = await storage.listCaptures();
    expect(kept!.source.permalink).toBe("file:///pile/first/same.gif");
    expect(kept!.user.tags.sort()).toEqual(["first", "second"]);
  });

  it("opens zips, and hands library exports to the library importer", async () => {
    const source = new MemoryStorage();
    await importFiles(source, [{ path: "a.png", file: png(9) }]);
    const { zip: exported } = await exportLibrary(source);

    const pile = zipSync({
      "memes/wow/amazing.gif": new Uint8Array(await gif(5).arrayBuffer()),
      "__MACOSX/memes/wow/._amazing.gif": strToU8("junk"),
      "memes/ChatExport/result.json": strToU8(JSON.stringify({ messages: [{ text: "saved for later", photo: "photos/p.png" }] })),
      "memes/ChatExport/photos/p.png": new Uint8Array(await png(6).arrayBuffer()),
    });
    const storage = new MemoryStorage();
    const result = await importFiles(storage, [
      { path: "pile.zip", file: new Blob([pile.slice().buffer]) },
      { path: "backup.zip", file: exported },
      { path: "broken.zip", file: new Blob(["not a zip"]) },
    ]);
    expect(result).toMatchObject({ total: 2, added: 2, failed: 1 });
    expect(result.libraries).toEqual([{ added: 1, merged: 0, errors: [] }]);
    const all = await storage.listCaptures();
    expect(all).toHaveLength(3);
    const wow = all.find((c) => c.media.mimeType === "image/gif")!;
    expect(wow.user.tags).toEqual(["wow"]);
    // The zip's single top folder ("memes") is the zip itself.
    expect(wow.source.permalink).toBe("file:///pile/wow/amazing.gif");
    expect(all.find((c) => c.context.caption === "saved for later")).toBeDefined();
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    const files = Array.from({ length: 20 }, (_, i) => ({ path: `p/${i}.png`, file: png(i) }));
    const result = await importFiles(new MemoryStorage(), files, {
      concurrency: 1,
      signal: controller.signal,
      onProgress: (p) => p.done === 3 && controller.abort(),
    });
    expect(result.cancelled).toBe(true);
    expect(result.done).toBeLessThan(20);
  });
});

describe("running the same import again", () => {
  const memory = () => {
    const map = new Map<string, string>();
    return { map, get: async (keys: readonly string[]) => new Map(keys.flatMap((k) => (map.has(k) ? [[k, map.get(k)!] as const] : []))), add: async (e: ReadonlyArray<readonly [string, string]>) => void e.forEach(([k, v]) => map.set(k, v)) };
  };

  it("does not read again what an earlier run kept, and reads what is new", async () => {
    const storage = new MemoryStorage();
    const seen = memory();
    const a = new File([png(1)], "a.png", { lastModified: 1 });
    const b = new File([png(2)], "b.png", { lastModified: 1 });
    const first = await importFiles(storage, [{ path: "pile/a.png", file: a }, { path: "pile/b.png", file: b }], { seen });
    expect(first).toMatchObject({ added: 2, duplicates: 0 });
    expect(seen.map.size).toBe(2);

    // A file that may not be read: the import must not touch it.
    const untouchable = new File([png(1)], "a.png", { lastModified: 1 });
    untouchable.arrayBuffer = () => Promise.reject(new Error("read again"));
    untouchable.slice = () => {
      throw new Error("read again");
    };
    const c = new File([png(3)], "c.png", { lastModified: 2 });
    const again = await importFiles(storage, [{ path: "pile/a.png", file: untouchable }, { path: "pile/b.png", file: b }, { path: "pile/c.png", file: c }], { seen });
    expect(again).toMatchObject({ added: 1, duplicates: 2, failed: 0 });

    // Removed from the library since: the person took it out, so it stays out.
    const [kept] = await storage.capturesWithHash!((await storage.listCaptures()).find((x) => x.context.mediaText === undefined && x.source.permalink.endsWith("b.png"))!.contentHash);
    await storage.deleteCapture(kept!.id);
    const third = await importFiles(storage, [{ path: "pile/b.png", file: b }], { seen });
    expect(third).toMatchObject({ added: 0, duplicates: 0, removed: 1 });
    expect(await storage.capturesWithHash!(kept!.contentHash)).toHaveLength(0);

    // Unless the person asks for it back.
    const back = await importFiles(storage, [{ path: "pile/b.png", file: b }], { seen, again: true });
    expect(back).toMatchObject({ added: 1, removed: 0 });
  });
});

describe("pictures the person removed", () => {
  it("stay out of a later import, even under another name, until asked for", async () => {
    const storage = new MemoryStorage();
    const removed = removedInMemory();
    await importFiles(storage, [{ path: "pile/a.png", file: png(1) }, { path: "pile/b.png", file: png(2) }], { removed });
    const a = (await storage.listCaptures()).find((c) => c.source.permalink.endsWith("a.png"))!;
    await deleteCaptureAndFile(storage, a.id, removed);
    expect(removed.all.has(a.contentHash)).toBe(true);

    // The same picture renamed, in a zip, next to a new one.
    const zip = zipSync({ "old/renamed.png": new Uint8Array(await png(1).arrayBuffer()), "old/new.png": new Uint8Array(await png(4).arrayBuffer()) });
    const later = await importFiles(storage, [{ path: "old.zip", file: new Blob([zip.slice().buffer]) }, { path: "pile/b.png", file: png(2) }], { removed });
    expect(later).toMatchObject({ added: 1, duplicates: 1, removed: 1 });
    expect(await storage.capturesWithHash!(a.contentHash)).toHaveLength(0);

    const back = await importFiles(storage, [{ path: "pile/a.png", file: png(1) }], { removed, again: true });
    expect(back).toMatchObject({ added: 1, removed: 0 });
  });

  it("are not noted while another record still holds the same picture", async () => {
    const storage = new MemoryStorage();
    const removed = removedInMemory();
    await importFiles(storage, [{ path: "x/a.png", file: png(7) }]);
    const [first] = await storage.listCaptures();
    // A second record of the same bytes (a made copy, an older device's record).
    await storage.putCapture({ ...first!, id: "second" });
    await deleteCaptureAndFile(storage, first!.id, removed);
    expect(removed.all.size).toBe(0);
  });
});

describe("bringing a library back from its folder", () => {
  it("restores every record with its tags from library.json, matching pictures by content whatever their names", async () => {
    const { MemoryStorage: Storage } = await import("@gonnakeepthis/core/testing");
    const { saveDraft } = await import("@gonnakeepthis/core");
    const { libraryJson } = await import("./portable");
    const before = new Storage();
    const one = await saveDraft({ file: gif(1), source: { site: "reddit", permalink: "https://www.reddit.com/r/a/1", originalMediaUrl: "https://i.redd.it/1.gif", nsfw: false }, context: { postTitle: "One", replies: [] } }, before);
    const two = await saveDraft({ file: png(2), source: { site: "reddit", permalink: "https://www.reddit.com/r/a/2", originalMediaUrl: "https://i.redd.it/2.png", nsfw: false }, context: { replies: [] } }, before);
    const captures = (await before.listCaptures()).map((c) => ({ ...c, user: { ...c.user, tags: [`tag-${c.id === one.capture.id ? "one" : "two"}`], notes: "kept" } }));

    const after = new Storage();
    const result = await importFiles(after, [
      { path: "GonnaKeepThis/library.json", file: new Blob([libraryJson(captures)]) },
      { path: "GonnaKeepThis/a - one - 12345678.gif", file: gif(1) },
      // The second picture was deleted by hand: its record still comes back, kept as a link.
    ]);
    expect(result.libraries).toHaveLength(1);
    expect(result.libraries[0]).toMatchObject({ added: 2 });
    expect(result.added).toBe(0); // nothing went in a second time as a plain file
    const back = await after.listCaptures();
    expect(back.map((c) => c.user.tags[0]).sort()).toEqual(["tag-one", "tag-two"]);
    expect(back.every((c) => c.user.notes === "kept")).toBe(true);
    expect(back.find((c) => c.id === one.capture.id)?.media.stored).toBe("file");
    expect(back.find((c) => c.id === two.capture.id)?.media.stored).toBe("link");
    expect(await after.getFile(one.capture.contentHash)).toBeDefined();
  });

  it("treats some other tool's library.json as a plain file", async () => {
    const result = await importFiles(new MemoryStorage(), [
      { path: "x/library.json", file: new Blob(['{"books":[]}']) },
      { path: "x/a.gif", file: gif(3) },
    ]);
    expect(result.libraries).toHaveLength(0);
    expect(result.added).toBe(1);
  });
});
