import { describe, expect, it } from "vitest";
import type { CaptureDraft } from "./capture";
import { imageDimensions, isAnimated, sniffMimeType } from "./media";
import { loadMedia } from "./fetch-media";
import { readCapture } from "./migrate";
import { buildCapture, saveDraft } from "./pipeline";
import { MemoryStorage } from "./testing";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? Array.from(p, (c) => c.charCodeAt(0)) : p)));

/** A minimal GIF with the given number of 1x1 frames. */
function gif(frames: number): Uint8Array {
  const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00];
  return bytes("GIF89a", [1, 0, 1, 0, 0x80, 0, 0], [0, 0, 0, 255, 255, 255], ...Array(frames).fill(frame), [0x3b]);
}

const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 0]);

const draft = (data: Uint8Array, type = ""): CaptureDraft => ({
  file: new Blob([data as BlobPart], { type }),
  source: {
    site: "reddit",
    permalink: "https://www.reddit.com/r/test/comments/abc/t/def/",
    originalMediaUrl: "https://i.redd.it/x.png",
    nsfw: false,
  },
  context: { replies: [], parentText: "what did you just say" },
});

const fixedNow = { now: () => new Date("2026-11-27T10:00:00.000Z") };

describe("sniffMimeType", () => {
  it.each([
    [gif(1), "image/gif"],
    [png, "image/png"],
    [bytes([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"],
    [bytes("RIFF", [0, 0, 0, 0], "WEBP"), "image/webp"],
    [bytes([0, 0, 0, 0x18], "ftypisom"), "video/mp4"],
    [bytes([0, 0, 0, 0x1c], "ftypavif"), "image/avif"],
    [bytes([0x1a, 0x45, 0xdf, 0xa3]), "video/webm"],
  ])("recognises %#", (input, expected) => {
    expect(sniffMimeType(input)).toBe(expected);
  });

  it("returns undefined for unknown bytes", () => {
    expect(sniffMimeType(bytes("<!doctype html>"))).toBeUndefined();
  });
});

describe("isAnimated", () => {
  it("tells single-frame from multi-frame GIFs", () => {
    expect(isAnimated("image/gif", gif(1))).toBe(false);
    expect(isAnimated("image/gif", gif(3))).toBe(true);
  });

  it("reads the WebP animation flag", () => {
    const animated = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [0, 0, 0, 0], [0x02]);
    const still = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [0, 0, 0, 0], [0x00]);
    expect(isAnimated("image/webp", animated)).toBe(true);
    expect(isAnimated("image/webp", still)).toBe(false);
  });

  it("treats video as animated and PNG as still", () => {
    expect(isAnimated("video/mp4", new Uint8Array())).toBe(true);
    expect(isAnimated("image/png", png)).toBe(false);
  });
});

describe("imageDimensions", () => {
  it("reads PNG, GIF, JPEG and WebP headers", () => {
    const pngHeader = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13], "IHDR", [0, 0, 2, 0x58], [0, 0, 1, 0x90]);
    expect(imageDimensions("image/png", pngHeader)).toEqual({ width: 600, height: 400 });
    expect(imageDimensions("image/gif", bytes("GIF89a", [0x40, 0x01, 0xf0, 0x00]))).toEqual({ width: 320, height: 240 });
    const jpeg = bytes([0xff, 0xd8], [0xff, 0xe0, 0, 4, 0, 0], [0xff, 0xc0, 0, 17, 8, 0x01, 0xe0, 0x02, 0x80, 3]);
    expect(imageDimensions("image/jpeg", jpeg)).toEqual({ width: 640, height: 480 });
    const vp8x = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [10, 0, 0, 0], [0, 0, 0, 0], [0x1f, 0x03, 0x00], [0xc7, 0x00, 0x00]);
    expect(imageDimensions("image/webp", vp8x)).toEqual({ width: 800, height: 200 });
    const vp8 = bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8 ", [0, 0, 0, 0], [0, 0, 0], [0x9d, 0x01, 0x2a], [0x2c, 0x01, 0x96, 0x00]);
    expect(imageDimensions("image/webp", vp8)).toEqual({ width: 300, height: 150 });
  });

  it("returns undefined for video and truncated files", () => {
    expect(imageDimensions("video/mp4", new Uint8Array(64))).toBeUndefined();
    expect(imageDimensions("image/png", bytes([0x89, 0x50]))).toBeUndefined();
  });
});

describe("buildCapture", () => {
  it("trusts the bytes over the declared type", async () => {
    const capture = await buildCapture(draft(gif(2), "text/html"), fixedNow);
    expect(capture.media).toEqual({
      mimeType: "image/gif",
      byteSize: gif(2).byteLength,
      animated: true,
      width: 1,
      height: 1,
      stored: "file",
    });
    expect(capture.id).toBe(capture.contentHash);
    expect(capture.createdAt).toBe("2026-11-27T10:00:00.000Z");
    expect(capture.context.parentText).toBe("what did you just say");
  });

  it("falls back to the declared type for unknown formats", async () => {
    const capture = await buildCapture(draft(bytes("????"), "image/x-thing"), fixedNow);
    expect(capture.media.mimeType).toBe("image/x-thing");
  });
});

describe("saveDraft", () => {
  it("stores file and record, then reports duplicates without overwriting", async () => {
    const storage = new MemoryStorage();
    const first = await saveDraft(draft(png), storage, fixedNow);
    expect(first.status).toBe("saved");
    expect(storage.files.has(first.capture.contentHash)).toBe(true);

    const tagged = { ...first.capture, user: { ...first.capture.user, tags: ["wtf"] } };
    await storage.putCapture(tagged);

    const second = await saveDraft(draft(png), storage, fixedNow);
    expect(second.status).toBe("duplicate");
    expect(second.capture.user.tags).toEqual(["wtf"]);
    expect(storage.captures.size).toBe(1);
  });

  it("adds the place a known file was found again as a sighting, once", async () => {
    const storage = new MemoryStorage();
    const first = await saveDraft(draft(png), storage, fixedNow);
    const elsewhere = draft(png);
    elsewhere.source = { ...elsewhere.source, permalink: "https://www.reddit.com/r/other/comments/zzz/x/", community: "other" };
    elsewhere.context = { postTitle: "a repost", replies: ["lol"] };

    const again = await saveDraft(elsewhere, storage, fixedNow);
    expect(again).toMatchObject({ status: "duplicate", newContext: true });
    expect(again.capture.sightings).toHaveLength(1);
    expect(again.capture.sightings[0]).toMatchObject({ source: { community: "other" }, context: { postTitle: "a repost" } });
    expect(again.capture.source).toEqual(first.capture.source);

    const thrice = await saveDraft(elsewhere, storage, fixedNow);
    expect(thrice).toMatchObject({ status: "duplicate", newContext: false });
    const same = await saveDraft(draft(png), storage, fixedNow);
    expect(same).toMatchObject({ newContext: false });
    expect((await storage.getCapture(first.capture.id))?.sightings).toHaveLength(1);
  });
});

describe("link-only items", () => {
  const serve = (status: number, body?: Uint8Array) =>
    (async () => new Response(status === 200 ? (body as BlobPart as BodyInit) : null, { status })) as unknown as typeof fetch;

  it("keeps the record and no file, then fetches and checks the original when used", async () => {
    const storage = new MemoryStorage();
    const { capture } = await saveDraft(draft(png), storage, { ...fixedNow, store: "link" });
    expect(capture.media.stored).toBe("link");
    expect(await storage.getFile(capture.contentHash)).toBeUndefined();

    const used = await loadMedia(storage, capture, { fetch: serve(200, png) });
    expect(used).toMatchObject({ ok: true, from: "source", verified: true });
    expect(await storage.getFile(capture.contentHash)).toBeUndefined();

    const kept = await loadMedia(storage, capture, { fetch: serve(200, png), keep: true });
    expect(kept).toMatchObject({ ok: true, verified: true });
    expect(await storage.getFile(capture.contentHash)).toBeDefined();
    expect((await storage.getCapture(capture.id))?.media.stored).toBe("file");
  });

  it("records a source that is gone or now serves something else", async () => {
    const storage = new MemoryStorage();
    const { capture } = await saveDraft(draft(png), storage, { ...fixedNow, store: "link" });
    expect(await loadMedia(storage, capture, { fetch: serve(404), ...fixedNow })).toMatchObject({ ok: false, reason: "gone" });
    expect((await storage.getCapture(capture.id))?.media.sourceGoneAt).toBe("2026-11-27T10:00:00.000Z");

    const changed = await loadMedia(storage, capture, { fetch: serve(200, gif(1)), keep: true });
    expect(changed).toMatchObject({ ok: true, verified: false });
    expect(await storage.getFile(capture.contentHash)).toBeUndefined();
  });

  it("gets its file when kept again with files on", async () => {
    const storage = new MemoryStorage();
    const { capture } = await saveDraft(draft(png), storage, { ...fixedNow, store: "link" });
    const again = await saveDraft(draft(png), storage, fixedNow);
    expect(again.status).toBe("duplicate");
    expect(again.capture.media.stored).toBe("file");
    expect(await storage.getFile(capture.contentHash)).toBeDefined();
  });

  it("migrates schema 3 records as stored files", async () => {
    const capture = await buildCapture(draft(png), fixedNow);
    const { stored: _s, ...media } = capture.media;
    const outcome = readCapture({ ...capture, schemaVersion: 3, media });
    expect(outcome.ok && outcome.capture.media.stored).toBe("file");
  });
});
