import type { Capture } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { inVersionOrder, pageCounts, topVersion, versionRoots, versionTiles, versionWord } from "./index";

const post = "https://www.reddit.com/r/x/comments/1abcde/t/";
const cap = (id: string, day: number, extra: Record<string, unknown> = {}): Capture =>
  ({
    id,
    createdAt: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`,
    source: { site: "reddit", permalink: post, originalMediaUrl: "https://i.example/a.jpg" },
    context: { replies: [] },
    sightings: [],
    user: { tags: [], favourite: false },
    usage: { count: 0 },
    media: { mimeType: "image/jpeg" },
    ...extra,
  }) as unknown as Capture;
const recipe = (more: Record<string, unknown> = {}) => ({ format: "image", captions: [], stickers: [], ...more });
const made = (fromId: string | undefined, more: Record<string, unknown> = {}) => ({ made: { ...(fromId ? { fromId } : {}), recipe: recipe(more), madeAt: "x" } });
const edited = (...fromIds: string[]) => ({ edited: { fromIds } });

describe("versions of one picture", () => {
  const original = cap("o", 1);
  const run = cap("run", 5, made("o", { captions: [{ text: "RUN" }] }));
  const crop = cap("crop", 3, made("o", { crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }));
  const hat = cap("hat", 4, edited("run"));
  const other = cap("other", 2);
  const all = [original, run, crop, hat, other];
  const roots = versionRoots(all);

  it("gathers edits, and edits of edits, under the first picture", () => {
    expect(Object.fromEntries(roots)).toEqual({ o: "o", run: "o", crop: "o", hat: "o", other: "other" });
  });

  it("keeps the edits together when the original is gone, and survives a loop", () => {
    expect([...versionRoots([run, crop]).values()]).toEqual(["o", "o"]);
    const a = cap("a", 1, made("b"));
    const b = cap("b", 2, made("a"));
    expect(versionRoots([a, b]).size).toBe(2);
  });

  it("leaves moments cut from something that moves, and pictures made from several, alone", () => {
    const video = cap("v", 1, { media: { mimeType: "video/mp4", durationMs: 10_000 } });
    const cut = cap("cut", 2, { ...made("v", { format: "gif", startMs: 1000, endMs: 3000 }), media: { mimeType: "image/gif", animated: true } });
    const clip = cap("clip", 2, { ...made("v", { format: "video", startMs: 0, endMs: 4000 }), media: { mimeType: "video/mp4" } });
    const frame = cap("frame", 2, made("v"));
    // All of it with words on: the video again.
    const worded = cap("worded", 3, { ...made("v", { format: "video", startMs: 0, endMs: 10_000 }), media: { mimeType: "video/mp4" } });
    const both = cap("both", 4, edited("o", "other"));
    const orphanCut = cap("orphan", 5, { ...made("gone", { format: "gif" }), media: { mimeType: "image/gif", animated: true } });
    const r = versionRoots([video, cut, clip, frame, worded, both, original, other, orphanCut]);
    expect(["cut", "clip", "frame", "worded", "both", "orphan"].map((id) => r.get(id))).toEqual(["cut", "clip", "frame", "v", "both", "orphan"]);
  });

  it("shows one tile where the first of them stood: the newest, or the one used last", () => {
    const { tiles, versions } = versionTiles([other, crop, original, run, hat], roots);
    expect(tiles.map((c) => c.id)).toEqual(["other", "run"]);
    expect(versions.get("run")!.map((c) => c.id)).toEqual(["o", "crop", "hat", "run"]);
    const sent = { ...crop, usage: { count: 1, lastUsedAt: "2026-12-06T00:00:00Z" } } as Capture;
    expect(topVersion([original, run, sent]).id).toBe("crop");
    expect(inVersionOrder([run, original], "o")[0]!.id).toBe("o");
  });

  it("shows the best match on top in a typed search, and stacks only what matched", () => {
    const { tiles, versions } = versionTiles([crop, run], roots, true);
    expect(tiles.map((c) => c.id)).toEqual(["crop"]);
    expect(versions.get("crop")!.map((c) => c.id)).toEqual(["crop", "run"]);
    expect(versionTiles([run], roots, true).versions.size).toBe(0);
  });

  it("names what each version is", () => {
    expect([original, run, crop, hat].map((c) => versionWord(c, "o"))).toEqual(["original", "words added", "cropped", "AI edit"]);
  });

  it("counts the versions of a picture once per post", () => {
    expect(pageCounts(all).get("reddit:1abcde")).toBe(5);
    expect(pageCounts(all, roots).get("reddit:1abcde")).toBe(2);
    expect(pageCounts([original, run], roots).get("item:o")).toBe(1);
  });
});
