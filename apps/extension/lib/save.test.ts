import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SaveRequest } from "./messages";
import { downloadMedia, FAILURE, handleSave, isStorageFull, MAX_DOWNLOAD_BYTES, storeFailure, videoHasSound } from "./save";

const enc = (s: string) => new TextEncoder().encode(s);
/** A tiny stand-in MP4: an ftyp box, then one 'hdlr' per track. */
const mp4 = (...tracks: string[]) => new Uint8Array([0, 0, 0, 16, ...enc("ftypisom"), 0, 0, 0, 0, ...tracks.flatMap((t) => [0, 0, 0, 32, ...enc(`hdlr\0\0\0\0\0\0\0\0${t}`), 0, 0, 0, 0])]);
const video = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "video/mp4" });

describe("a Reddit video, kept whole", () => {
  const videoRequest: SaveRequest = {
    ...request,
    source: { ...request.source, originalMediaUrl: "https://v.redd.it/vid1" },
    files: ["https://packaged-media.redd.it/vid1/pb/m2-res_720p.mp4?s=sig"],
  };

  it("keeps the page's packaged file when it comes, with its sound, and says nothing about sound", async () => {
    const storage = new MemoryStorage();
    const seen: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return String(input).startsWith("https://packaged-media.redd.it/") ? new Response(video(mp4("vide", "soun"))) : new Response("", { status: 404 });
    }) as typeof fetch;
    const got = await handleSave(videoRequest, storage, fetchFn);
    expect(got).toMatchObject({ ok: true, status: "saved" });
    expect(got.ok && got.silent).toBeFalsy();
    expect(seen).toEqual(["https://packaged-media.redd.it/vid1/pb/m2-res_720p.mp4?s=sig"]);
    const [item] = await storage.listCaptures();
    expect(item!.source.originalMediaUrl).toBe("https://v.redd.it/vid1");
    expect(item!.media.stored).toBe("file");
  });

  const MASTER = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="5",NAME="64",URI="HLS_AUDIO_64.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="6",NAME="128",URI="HLS_AUDIO_128.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360,AUDIO="6"\nHLS_360.m3u8\n';
  const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, "../../../tools/e2e/fixtures", name)));

  it("joins the picture and the sound behind the stream into one file with both tracks", async () => {
    const storage = new MemoryStorage();
    const seen: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      // The player's own stream list (a comment video's address) is read, not the bare one.
      if (url === "https://v.redd.it/link/p1/asset/vid1/HLSPlaylist.m3u8?a=1") return new Response(MASTER);
      if (url === "https://v.redd.it/link/p1/asset/vid1/HLS_360.m3u8") return new Response('#EXTM3U\n#EXT-X-MAP:URI="CMAF_360.mp4"\n#EXTINF:4,\nCMAF_360.mp4\n');
      if (url === "https://v.redd.it/link/p1/asset/vid1/HLS_AUDIO_128.m3u8") return new Response('#EXTM3U\n#EXT-X-MAP:URI="CMAF_AUDIO_128.mp4"\n#EXTINF:4,\nCMAF_AUDIO_128.mp4\n');
      if (url === "https://v.redd.it/link/p1/asset/vid1/CMAF_360.mp4") return new Response(video(fixture("stream-picture.mp4")));
      if (url === "https://v.redd.it/link/p1/asset/vid1/CMAF_AUDIO_128.mp4") return new Response(video(fixture("stream-sound.mp4")));
      return new Response("", { status: 403 });
    }) as typeof fetch;
    const got = await handleSave({ ...videoRequest, files: ["https://v.redd.it/link/p1/asset/vid1/HLSPlaylist.m3u8?a=1"] }, storage, fetchFn);
    expect(got).toMatchObject({ ok: true, status: "saved" });
    expect(got.ok && got.silent).toBeFalsy();
    expect(seen).not.toContain("https://v.redd.it/link/p1/asset/vid1/HLS_AUDIO_64.m3u8");
    const [item] = await storage.listCaptures();
    expect(item!.media.mimeType).toBe("video/mp4");
    const file = await storage.getFile(item!.contentHash);
    expect(await videoHasSound(file!)).toBe(true);
    expect(file!.size).toBeGreaterThan(fixture("stream-picture.mp4").length + 4000);
  });

  it("says nothing about sound for a video that has none to begin with", async () => {
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://v.redd.it/vid1/HLSPlaylist.m3u8") return new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360\nHLS_360.m3u8\n");
      if (url === "https://v.redd.it/vid1/HLS_360.m3u8") return new Response('#EXTM3U\n#EXT-X-MAP:URI="CMAF_360.mp4"\n#EXTINF:4,\nCMAF_360.mp4\n');
      if (url === "https://v.redd.it/vid1/CMAF_360.mp4") return new Response(video(mp4("vide")));
      return new Response("", { status: 403 });
    }) as typeof fetch;
    const got = await handleSave(videoRequest, new MemoryStorage(), fetchFn);
    expect(got).toMatchObject({ ok: true, status: "saved" });
    expect(got.ok && got.silent).toBeFalsy();
  });

  it("falls back to the picture alone when the sound cannot be had or joined, and says it came without sound", async () => {
    const storage = new MemoryStorage();
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://v.redd.it/vid1/HLSPlaylist.m3u8") return new Response(MASTER);
      // The sound is there, but this picture file is not in fragments: nothing to join it into.
      if (url === "https://v.redd.it/vid1/HLS_AUDIO_128.m3u8") return new Response('#EXTM3U\n#EXT-X-MAP:URI="CMAF_AUDIO_128.mp4"\n#EXTINF:4,\nCMAF_AUDIO_128.mp4\n');
      if (url === "https://v.redd.it/vid1/CMAF_AUDIO_128.mp4") return new Response(video(fixture("stream-sound.mp4")));
      if (url === "https://v.redd.it/vid1/HLS_360.m3u8") return new Response('#EXTM3U\n#EXT-X-MAP:URI="CMAF_360.mp4"\n#EXTINF:4,\nCMAF_360.mp4\n');
      if (url === "https://v.redd.it/vid1/CMAF_360.mp4") return new Response(video(mp4("vide")));
      return new Response("", { status: 403 });
    }) as typeof fetch;
    expect(await handleSave(videoRequest, storage, fetchFn)).toMatchObject({ ok: true, status: "saved", silent: true });
    // Even in link-only keeping, a video found for a stream is kept as a file.
    const linkOnly = new MemoryStorage();
    await handleSave(videoRequest, linkOnly, fetchFn, { store: "link" });
    expect((await linkOnly.listCaptures())[0]!.media.stored).toBe("file");
  });

  it("says plainly when Reddit hands over no file", async () => {
    const got = await handleSave(videoRequest, new MemoryStorage(), (async () => new Response("", { status: 403 })) as unknown as typeof fetch);
    expect(got).toMatchObject({ ok: false, error: expect.stringMatching(/Reddit did not hand over a file/) });
  });
});

describe("videoHasSound", () => {
  it("reads the tracks of an MP4", async () => {
    expect(await videoHasSound(video(mp4("vide", "soun")))).toBe(true);
    expect(await videoHasSound(video(mp4("vide")))).toBe(false);
    expect(await videoHasSound(new Blob([png], { type: "image/png" }))).toBeUndefined();
  });
});

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const request: SaveRequest = {
  type: "gonnakeepthis/save",
  source: {
    site: "reddit",
    permalink: "https://www.reddit.com/r/test/comments/abc/t/def/",
    originalMediaUrl: "https://i.redd.it/x.png",
    nsfw: false,
  },
  context: { replies: [] },
};

const respond = (body: BlobPart, init: ResponseInit & { type?: string } = {}) =>
  (async () => new Response(new Blob([body], { type: init.type ?? "image/png" }), init)) as unknown as typeof fetch;

describe("handleSave", () => {
  it("downloads and saves, then reports a duplicate", async () => {
    const storage = new MemoryStorage();
    const first = await handleSave(request, storage, respond(png));
    expect(first).toMatchObject({ ok: true, status: "saved" });
    const second = await handleSave(request, storage, respond(png));
    expect(second).toMatchObject({ ok: true, status: "duplicate" });
  });

  it("refuses files over the size limit and non-web addresses", async () => {
    const big = respond(png, { headers: { "content-length": String(200 * 1024 * 1024) } });
    expect(await handleSave(request, new MemoryStorage(), big)).toMatchObject({ ok: false, error: expect.stringMatching(/limit/) });
    const local = { ...request, source: { ...request.source, originalMediaUrl: "file:///etc/passwd" } };
    expect(await handleSave(local, new MemoryStorage(), respond(png))).toEqual({ ok: false, error: "not a web address" });
  });

  it("refuses an HTML viewer page instead of the media", async () => {
    const result = await handleSave(request, new MemoryStorage(), respond("<html>", { type: "text/html; charset=utf-8" }));
    expect(result).toEqual({ ok: false, error: "got a web page instead of the media file" });
  });

  it("reports HTTP and network errors", async () => {
    expect(await handleSave(request, new MemoryStorage(), respond("", { status: 403 }))).toEqual({
      ok: false,
      error: "the site refused the download (HTTP 403)",
    });
    const failing = (async () => {
      throw new TypeError("network down");
    }) as unknown as typeof fetch;
    expect(await handleSave(request, new MemoryStorage(), failing)).toEqual({ ok: false, error: "the site did not let the extension download it" });
  });
});

describe("the save message", () => {
  it("cuts a long list of files to try instead of refusing the keep", async () => {
    const { SaveRequestSchema } = await import("./messages");
    const files = Array.from({ length: 21 }, (_, i) => `https://packaged-media.redd.it/v/pb/m2-res_${i}p.mp4`);
    const parsed = SaveRequestSchema.parse({ ...request, files });
    expect(parsed.files).toHaveLength(16);
    expect(parsed.files![0]).toBe(files[0]);
  });
});

describe("failure words and the size limit", () => {
  const big = (bytes: number, declared?: number) =>
    (async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (let left = bytes; left > 0; left -= 1024 * 1024) c.enqueue(new Uint8Array(Math.min(left, 1024 * 1024)));
            c.close();
          },
        }),
        { headers: { "content-type": "image/gif", ...(declared === undefined ? {} : { "content-length": String(declared) }) } },
      )) as unknown as typeof fetch;

  it("counts the bytes instead of trusting content-length", async () => {
    const got = await downloadMedia("https://i.redd.it/a.gif", big(MAX_DOWNLOAD_BYTES + 2 * 1024 * 1024, 1000));
    expect(got).toMatchObject({ ok: false, error: expect.stringContaining("over 100 MB") });
  });

  it("keeps a file under the limit whole, with its type", async () => {
    const got = await downloadMedia("https://i.redd.it/a.gif", big(3 * 1024 * 1024));
    expect(got.ok && got.file.size).toBe(3 * 1024 * 1024);
    expect(got.ok && got.file.type).toBe("image/gif");
  });

  it("says offline when the device is offline, not that the site refused", async () => {
    const was = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      const got = await downloadMedia("https://i.redd.it/a.gif", (async () => {
        throw new TypeError("Failed to fetch");
      }) as unknown as typeof fetch);
      expect(got).toEqual({ ok: false, error: FAILURE.offline });
    } finally {
      if (was) Object.defineProperty(navigator, "onLine", was);
      else delete (navigator as { onLine?: boolean }).onLine;
    }
  });

  it("knows a full disk in its different words", () => {
    expect(isStorageFull(new DOMException("x", "QuotaExceededError"))).toBe(true);
    expect(isStorageFull({ name: "AbortError", inner: { name: "QuotaExceededError" } })).toBe(true);
    expect(isStorageFull(new Error("Disk is full"))).toBe(true);
    expect(isStorageFull(new Error("not found"))).toBe(false);
    expect(storeFailure(new DOMException("x", "QuotaExceededError"))).toBe(FAILURE.full);
  });
});
