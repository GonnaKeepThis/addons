import type { Capture } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { aroundCounts, aroundSections, placeKey } from "./index";

const cap = (id: string, o: { post?: string; community?: string; site?: string; tags?: string[]; hash?: string; day?: number; fromId?: string } = {}): Capture =>
  ({
    id,
    createdAt: `2026-12-${String(o.day ?? 1).padStart(2, "0")}T00:00:00Z`,
    ...(o.hash ? { perceptualHash: o.hash } : {}),
    source: { site: o.site ?? "reddit", ...(o.community ? { community: o.community } : {}), permalink: o.post ?? `https://www.reddit.com/r/x/comments/${id}zz/t/`, originalMediaUrl: `https://i.example/${id}.gif` },
    context: { postTitle: "film critic", replies: [] },
    sightings: [],
    user: { tags: o.tags ?? [], favourite: false },
    usage: { count: 0 },
    media: { mimeType: "image/gif" },
    ...(o.fromId ? { made: { fromId: o.fromId, recipe: { startMs: 0 }, madeAt: "x" } } : {}),
  }) as unknown as Capture;

describe("around this", () => {
  const post = "https://www.reddit.com/r/SipsTea/comments/1abcde/critic/";
  const anchor = cap("a", { post, community: "SipsTea", tags: ["critic", "cinema"], hash: "ffffffff00000000" });
  const twin = cap("twin", { community: "funny", hash: "ffffffff00000001" }); // the same picture, another file
  const samePost = cap("p1", { post, community: "SipsTea", day: 3 });
  const cut = cap("cut", { site: "made", fromId: "a", day: 2 });
  const sameSub = cap("s1", { community: "sipstea" });
  const tagged2 = cap("t2", { community: "pics", tags: ["critic", "cinema"] });
  const tagged1 = cap("t1", { community: "pics", tags: ["cinema"] });
  const other = cap("o", { community: "aww" });
  const all = [other, tagged1, tagged2, sameSub, cut, samePost, twin, anchor];

  it("puts each picture in the closest group, the picture itself first", () => {
    const s = aroundSections(anchor, all);
    expect(s.map((x) => [x.id, x.items.map((c) => c.id)])).toEqual([
      ["like", ["a", "twin"]],
      ["page", ["p1", "cut"]],
      ["place", ["s1"]],
      ["tags", ["t2", "t1"]],
      ["rest", ["o"]],
    ]);
  });

  it("counts each door over the whole library, without the picture itself or its own versions (the cut)", () => {
    expect(aroundCounts(anchor, all)).toEqual({ like: 1, page: 1, place: 1, tags: 2 });
  });

  it("leaves empty groups out and still leads with the picture", () => {
    const lone = cap("lone", { site: "import" });
    expect(aroundSections(lone, [other, lone]).map((x) => [x.id, x.items.map((c) => c.id)])).toEqual([["rest", ["lone", "o"]]]);
    expect(placeKey(lone)).toBeUndefined();
  });
});
