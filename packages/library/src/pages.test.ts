import type { Capture } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { fromSamePage, LibraryIndex, madeFrom, mainPage, pageCounts, pageKey, pageLabel } from "./index";

const cap = (id: string, permalink: string, extra: Partial<Capture> = {}): Capture =>
  ({
    id,
    createdAt: `2026-12-0${id.length}T00:00:00Z`,
    source: { site: permalink.includes("reddit") ? "reddit" : "web", community: "ProgrammerHumor", permalink, originalMediaUrl: `https://i.example/${id}.gif` },
    context: { postTitle: "when the boss walks in", replies: [] },
    sightings: [],
    user: { tags: [], favourite: false },
    usage: { count: 0 },
    media: { mimeType: "image/gif" },
    ...extra,
  }) as unknown as Capture;

describe("pageKey", () => {
  it("treats every route to one Reddit post as one page", () => {
    const k = "reddit:1abcde";
    expect(pageKey("https://www.reddit.com/r/x/comments/1abcde/some_title/")).toBe(k);
    expect(pageKey("https://old.reddit.com/r/x/comments/1abcde/some_title/kq1x2y3/?context=3")).toBe(k);
    expect(pageKey("https://redd.it/1abcde")).toBe(k);
    expect(pageKey("https://www.reddit.com/gallery/1abcde")).toBe(k);
  });

  it("drops tracking bits but keeps what picks the page", () => {
    expect(pageKey("https://example.com/a/b/?utm_source=x&fbclid=y")).toBe("example.com/a/b");
    expect(pageKey("https://www.youtube.com/watch?v=abc&si=zzz")).toBe("youtube.com/watch?v=abc");
    // A YouTube video is one page whatever address it was taken from.
    for (const a of ["https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=62s", "https://youtu.be/aqz-KE-bpKQ", "https://m.youtube.com/shorts/aqz-KE-bpKQ", "https://www.youtube.com/embed/aqz-KE-bpKQ"])
      expect(pageKey(a)).toBe("youtube:aqz-KE-bpKQ");
    expect(pageKey("https://x.com/someone/status/123/photo/1")).toBe("x:123");
    expect(pageKey("file:///pile/a%20b.mp4")).toBe("file:/pile/a b.mp4");
    expect(pageKey("not a url")).toBeUndefined();
  });
});

describe("same page", () => {
  const post = "https://www.reddit.com/r/ProgrammerHumor/comments/1abcde/when_the_boss/";
  const video = cap("v", post, { media: { mimeType: "video/mp4" } } as Partial<Capture>);
  const cutA = cap("aa", post, { made: { fromId: "v", recipe: { startMs: 4000 }, madeAt: "x" } } as unknown as Partial<Capture>);
  const cutB = cap("bbb", "https://v.redd.it/zzz", { made: { fromId: "v", recipe: { startMs: 1000 }, madeAt: "x" } } as unknown as Partial<Capture>);
  const reply = cap("cccc", `${post}kq1x2y3/`);
  const other = cap("ddddd", "https://www.reddit.com/r/funny/comments/9zzzzz/x/");
  const all = [video, cutA, cutB, reply, other];

  it("counts, picks the main page and filters by it", () => {
    const counts = pageCounts(all);
    expect(mainPage(reply, counts)).toEqual({ key: "reddit:1abcde", count: 3 });
    expect(mainPage(other, counts)).toBeUndefined();
    // cutB's own address is elsewhere, but it was cut from the video.
    expect(mainPage(cutB, counts)).toEqual({ key: "item:v", count: 3 });
    const index = new LibraryIndex(all);
    expect(index.search({ page: "reddit:1abcde" }).map((c) => c.id).sort()).toEqual(["aa", "cccc", "v"]);
  });

  it("lists the rest from the same page, and the cuts of a video in time order", () => {
    expect(fromSamePage(video, all).map((c) => c.id).sort()).toEqual(["aa", "bbb", "cccc"]);
    expect(fromSamePage(other, all)).toEqual([]);
    expect(madeFrom(all, { id: "v" }).map((c) => c.id)).toEqual(["bbb", "aa"]);
    expect(pageLabel("reddit:1abcde", all)).toEqual({ title: "when the boss walks in", where: "r/ProgrammerHumor" });
  });
});

describe("clean exit", () => {
  it("names a made GIF by its own words, never by where it was cut from", async () => {
    const { downloadName } = await import("./index");
    const made = cap("m", "file:///Users/someone/Private/clip.mp4", {
      contentHash: "ab".repeat(32),
      media: { mimeType: "image/gif" },
      made: { recipe: { captions: [{ text: "Când vine șeful!" }] }, madeAt: "x" },
    } as unknown as Partial<Capture>);
    expect(downloadName(made)).toBe("cand-vine-seful-abababab.gif");
    const bare = { ...made, made: { ...made.made!, recipe: { ...made.made!.recipe, captions: [] } } } as Capture;
    expect(downloadName(bare)).toBe("gif-abababab.gif");
  });
});
