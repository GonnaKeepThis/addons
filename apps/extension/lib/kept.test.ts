import type { Capture } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { ALIASES_KEY, KeptIndex, mediaKey } from "./kept";

const capture = (id: string, original: string, sightings: string[] = []) =>
  ({
    id,
    source: { originalMediaUrl: original },
    sightings: sightings.map((u) => ({ source: { originalMediaUrl: u } })),
  }) as unknown as Capture;

function library(initial: Capture[]) {
  const rows = new Map(initial.map((c) => [c.id, c]));
  let lists = 0;
  return {
    rows,
    lists: () => lists,
    listCaptures: async () => {
      lists += 1;
      return [...rows.values()];
    },
    getCapture: async (id: string) => rows.get(id),
  };
}

function aliasStore() {
  const data: Record<string, unknown> = {};
  return { data, get: async (k: string) => (k in data ? { [k]: data[k] } : {}), set: async (items: Record<string, unknown>) => void Object.assign(data, items) };
}

describe("mediaKey", () => {
  it("treats every file and stream of a Reddit video as the video", () => {
    const key = mediaKey("https://v.redd.it/abc123");
    expect(key).toBe("v.redd.it/abc123");
    // What a Reddit import keeps, what the page streams, Reddit's packaged MP4 and a comment's asset.
    expect(mediaKey("https://v.redd.it/abc123/DASH_720.mp4?source=fallback")).toBe(key);
    expect(mediaKey("https://v.redd.it/abc123/HLSPlaylist.m3u8?a=1")).toBe(key);
    expect(mediaKey("https://packaged-media.redd.it/abc123/pb/m2-res_480p.mp4?s=x")).toBe(key);
    expect(mediaKey("https://v.redd.it/link/post1/asset/abc123/HLSPlaylist.m3u8")).toBe(key);
  });

  it("treats a Reddit preview at any width as its original", () => {
    expect(mediaKey("https://preview.redd.it/funny-cat-v0-abc123.png?width=640&s=sig")).toBe(mediaKey("https://i.redd.it/abc123.png"));
    expect(mediaKey("https://i.redd.it/abc123.png")).toBe(mediaKey("https://preview.redd.it/abc123.png?width=300"));
  });

  it("keeps the query on other hosts, where it can name the file", () => {
    expect(mediaKey("https://example.com/img?id=1")).not.toBe(mediaKey("https://example.com/img?id=2"));
    expect(mediaKey("https://example.com/a.png#x")).toBe(mediaKey("https://example.com/a.png"));
  });

  it("maps Giphy renditions to the GIF", () => {
    expect(mediaKey("https://media2.giphy.com/media/v1.Y2lk/AbC123/giphy.webp")).toBe(mediaKey("https://i.giphy.com/AbC123.gif"));
  });

  it("refuses what is not a web address", () => {
    expect(mediaKey("blob:https://x/1")).toBeUndefined();
    expect(mediaKey("nope")).toBeUndefined();
  });
});

describe("KeptIndex", () => {
  it("finds an item by its original, a sighting's original, or a preview of either", async () => {
    const index = new KeptIndex(library([capture("a", "https://i.redd.it/one.png", ["https://i.redd.it/two.gif"])]));
    expect(await index.lookup(["https://preview.redd.it/x-v0-one.png?width=300"])).toBe("a");
    expect(await index.lookup(["https://i.redd.it/two.gif"])).toBe("a");
    expect(await index.lookup(["https://i.redd.it/three.png"])).toBeUndefined();
  });

  it("reads the library once and follows changes from any context", async () => {
    const lib = library([capture("a", "https://i.redd.it/one.png")]);
    const index = new KeptIndex(lib);
    await index.lookup(["https://i.redd.it/one.png"]);
    lib.rows.set("b", capture("b", "https://i.redd.it/new.png"));
    await index.changed({ kind: "upsert", ids: ["b"] });
    expect(await index.lookup(["https://i.redd.it/new.png"])).toBe("b");
    lib.rows.delete("a");
    await index.changed({ kind: "delete", ids: ["a"] });
    expect(await index.lookup(["https://i.redd.it/one.png"])).toBeUndefined();
    expect(lib.lists()).toBe(1);
    await index.changed({ kind: "reset" });
    await index.lookup(["https://i.redd.it/new.png"]);
    expect(lib.lists()).toBe(2);
  });

  it("knows a fresh keep at once, by the address the user pointed at, across a worker restart", async () => {
    const lib = library([]);
    const store = aliasStore();
    const index = new KeptIndex(lib, store);
    expect(await index.lookup(["https://external-preview.redd.it/hash.gif?s=1"])).toBeUndefined();
    lib.rows.set("g", capture("g", "https://media.giphy.com/media/Zz9/giphy.gif"));
    await index.remember("https://external-preview.redd.it/hash.gif?s=1", "g");
    expect(await index.lookup(["https://external-preview.redd.it/hash.gif?s=2"])).toBe("g");
    expect(store.data[ALIASES_KEY]).toBeDefined();
    // A new worker reads the remembered address back.
    const restarted = new KeptIndex(lib, store);
    expect(await restarted.lookup(["https://external-preview.redd.it/hash.gif"])).toBe("g");
    // Deleted from the library: the alias no longer counts.
    lib.rows.delete("g");
    const after = new KeptIndex(lib, store);
    expect(await after.lookup(["https://external-preview.redd.it/hash.gif"])).toBeUndefined();
  });

  it("does not keep a read that raced a change", async () => {
    const lib = library([capture("a", "https://i.redd.it/one.png")]);
    const index = new KeptIndex(lib);
    const pending = index.lookup(["https://i.redd.it/late.png"]);
    lib.rows.set("b", capture("b", "https://i.redd.it/late.png"));
    await index.changed({ kind: "upsert", ids: ["b"] });
    expect(await pending).toBe("b");
  });
});
