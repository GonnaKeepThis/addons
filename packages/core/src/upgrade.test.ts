import { describe, expect, it } from "vitest";
import type { Capture, MediaInfo } from "./capture";
import { isLesserCopy, knownOriginal, mayHaveBetter } from "./originals";
import { buildCapture, saveDraft } from "./pipeline";
import { MemoryStorage } from "./testing";
import { compareMedia, mediaInfoOf, replaceOriginal } from "./upgrade";

/** A minimal animated GIF of the given size; `seed` changes the bytes, not the picture's header. */
export function gifOf(width: number, height: number, seed = 0): Uint8Array {
  const le = (n: number) => [n & 0xff, n >> 8];
  const frame = [0x2c, 0, 0, 0, 0, ...le(width), ...le(height), 0x00, 0x02, 0x02, 0x44, 0x01, 0x00];
  const comment = [0x21, 0xfe, 1, seed & 0xff, 0];
  return new Uint8Array([
    ...Array.from("GIF89a", (c) => c.charCodeAt(0)),
    ...le(width),
    ...le(height),
    0x80,
    0,
    0,
    0,
    0,
    0,
    255,
    255,
    255,
    ...comment,
    ...frame,
    ...frame,
    0x3b,
  ]);
}

const blob = (b: Uint8Array, type = "image/gif") => new Blob([b as BlobPart], { type });
const now = () => new Date("2026-12-02T12:00:00.000Z");
const proxy = "https://external-preview.redd.it/_F1A2fdFMWQp06BuoTKRn9meAR8ESACSwobFXYanfew.gif?auto=webp&s=cc3d";

async function keptProxyCopy(storage: MemoryStorage, stored: "file" | "link" = "file"): Promise<Capture> {
  const result = await saveDraft(
    {
      file: blob(gifOf(240, 136)),
      source: { site: "reddit", permalink: "https://www.reddit.com/r/pics/comments/1y6a3t6/t/19t8gl57jfgyo/", originalMediaUrl: proxy, nsfw: false },
      context: { replies: [] },
    },
    storage,
    { store: stored },
  );
  await storage.putCapture({ ...result.capture, user: { tags: ["ceausescu"], favourite: true }, usage: { count: 3, recent: [] } });
  return (await storage.getCapture(result.capture.id))!;
}

describe("knownOriginal and isLesserCopy", () => {
  it.each([
    ["https://media2.giphy.com/media/v1.Y2lk/VFZDuY0nePXry/200w.webp", "https://i.giphy.com/VFZDuY0nePXry.gif"],
    ["https://i.giphy.com/VFZDuY0nePXry.webp", "https://i.giphy.com/VFZDuY0nePXry.gif"],
    ["https://giphy.com/gifs/funny-cat-VFZDuY0nePXry", "https://i.giphy.com/VFZDuY0nePXry.gif"],
    ["https://media.tenor.com/abcDEFAAAAM/dance.gif", "https://media.tenor.com/abcDEFAAAAC/dance.gif"],
    ["https://preview.redd.it/looping-trebuchet-v0-ru800tp69j3i1.gif?width=640&format=png8&s=x", "https://i.redd.it/ru800tp69j3i1.gif"],
  ])("%s -> %s", (from, to) => {
    expect(knownOriginal(from)).toBe(to);
    expect(isLesserCopy(from)).toBe(true);
  });

  it("knows originals and Reddit's proxy", () => {
    expect(isLesserCopy("https://i.giphy.com/VFZDuY0nePXry.gif")).toBe(false);
    expect(isLesserCopy("https://i.redd.it/ru800tp69j3i1.gif")).toBe(false);
    expect(isLesserCopy("https://media.tenor.com/abcDEFAAAAC/dance.gif")).toBe(false);
    expect(isLesserCopy(proxy)).toBe(true);
    // Imgur: an extension alone is not a lesser copy, a size letter is.
    expect(isLesserCopy("https://i.imgur.com/AbCdEfG.jpg")).toBe(false);
    expect(isLesserCopy("https://i.imgur.com/AbCdEfGm.jpg")).toBe(true);
  });
});

describe("compareMedia", () => {
  const m = (over: Partial<MediaInfo>): MediaInfo => ({ mimeType: "image/gif", byteSize: 1000, animated: true, width: 240, height: 136, stored: "file", ...over });
  it("takes more pixels of the same shape", () => {
    expect(compareMedia(m({}), m({ width: 480, height: 272 })).better).toBe(true);
  });
  it("refuses smaller, cropped, still or non-GIF files", () => {
    expect(compareMedia(m({}), m({ width: 120, height: 68 })).better).toBe(false);
    expect(compareMedia(m({}), m({ width: 480, height: 480 })).better).toBe(false);
    expect(compareMedia(m({}), m({ animated: false, width: 480, height: 272 })).better).toBe(false);
    expect(compareMedia(m({}), m({ mimeType: "video/mp4", width: 480, height: 272 })).better).toBe(false);
  });
  it("with the same pixels, takes a GIF over WebP and a fuller file over a recompressed one", () => {
    expect(compareMedia(m({ mimeType: "image/webp" }), m({})).better).toBe(true);
    expect(compareMedia(m({}), m({ byteSize: 5000 })).better).toBe(true);
    expect(compareMedia(m({}), m({ byteSize: 500 })).better).toBe(false);
  });
});

describe("replaceOriginal", () => {
  it("swaps the file and keeps the item: id, tags, uses", async () => {
    const storage = new MemoryStorage();
    const before = await keptProxyCopy(storage);
    const original = blob(gifOf(480, 272));
    const result = await replaceOriginal(storage, before, original, "https://i.giphy.com/VFZDuY0nePXry.gif", { now });
    expect(result.status).toBe("replaced");
    const after = (await storage.getCapture(before.id))!;
    expect(after.id).toBe(before.id);
    expect(after.contentHash).not.toBe(before.contentHash);
    expect(after.media).toMatchObject({ width: 480, height: 272, animated: true, stored: "file", originalFoundAt: now().toISOString() });
    expect(after.source.originalMediaUrl).toBe("https://i.giphy.com/VFZDuY0nePXry.gif");
    expect(after.user.tags).toEqual(["ceausescu"]);
    expect(after.usage.count).toBe(3);
    expect(storage.files.has(after.contentHash)).toBe(true);
    expect(storage.files.has(before.contentHash)).toBe(false);
    expect(mayHaveBetter(after)).toBe(false);
    expect(mayHaveBetter(before)).toBe(true);
  });

  it("keeps a link-only item link-only, at the better address", async () => {
    const storage = new MemoryStorage();
    const before = await keptProxyCopy(storage, "link");
    await replaceOriginal(storage, before, blob(gifOf(480, 272)), "https://i.giphy.com/VFZDuY0nePXry.gif", { now });
    const after = (await storage.getCapture(before.id))!;
    expect(after.media.stored).toBe("link");
    expect(storage.files.size).toBe(0);
  });

  it("leaves both alone when the original is already another item", async () => {
    const storage = new MemoryStorage();
    const before = await keptProxyCopy(storage);
    const original = blob(gifOf(480, 272));
    const other = await saveDraft({ file: original, source: { ...before.source, originalMediaUrl: "https://i.giphy.com/x.gif" }, context: { replies: [] } }, storage);
    const result = await replaceOriginal(storage, before, original, "https://i.giphy.com/x.gif", { now });
    expect(result).toEqual({ status: "exists", otherId: other.capture.id });
    expect((await storage.getCapture(before.id))!.contentHash).toBe(before.contentHash);
  });

  it("afterwards, keeping either file again finds the same item and leaves its file alone", async () => {
    const storage = new MemoryStorage();
    const before = await keptProxyCopy(storage);
    const original = gifOf(480, 272);
    await replaceOriginal(storage, before, blob(original), "https://i.giphy.com/VFZDuY0nePXry.gif", { now });
    const after = (await storage.getCapture(before.id))!;

    const again = await saveDraft({ file: blob(original), source: before.source, context: { replies: [] } }, storage);
    expect(again.status).toBe("duplicate");
    expect(again.capture.id).toBe(before.id);

    const lesser = await saveDraft({ file: blob(gifOf(240, 136)), source: before.source, context: { replies: [] } }, storage);
    expect(lesser.status).toBe("duplicate");
    expect(lesser.capture.id).toBe(before.id);
    expect(storage.captures.size).toBe(1);
    const file = storage.files.get(after.contentHash)!;
    expect(mediaInfoOf(new Uint8Array(await file.arrayBuffer()), "").width).toBe(480);
  });

  it("does nothing when the record changed meanwhile", async () => {
    const storage = new MemoryStorage();
    const before = await keptProxyCopy(storage);
    const moved = await buildCapture({ file: blob(gifOf(300, 170)), source: before.source, context: before.context });
    await storage.putCapture({ ...before, contentHash: moved.contentHash });
    const result = await replaceOriginal(storage, before, blob(gifOf(480, 272)), "https://i.giphy.com/x.gif", { now });
    expect(result.status).toBe("stale");
  });
});
