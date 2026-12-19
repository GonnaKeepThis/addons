// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mapThread } from "./map";

// Scrubbed outerHTML of real pages: see fixtures/recorded/README.md.
const load = (name: string) => {
  document.body.innerHTML = readFileSync(join(import.meta.dirname, "../fixtures/recorded", name), "utf8");
};

describe("the reactions in a thread", () => {
  it("finds the GIF comments and the picture that answers one, in thread order, each with what it answered", () => {
    load("comments-giphy-pics.html");
    const map = mapThread(document);
    expect(map.reactions.map((r) => [r.kind, r.depth, r.author, r.setupAuthor ?? "the post"])).toEqual([
      ["gif", 0, "user2", "the post"],
      ["picture", 1, "user3", "user2"],
      ["gif", 0, "user4", "the post"],
    ]);
    // A reply to the post answers its title; a reply to a GIF with no words answers "a picture".
    expect(map.reactions[0]!.setup).toBe(document.querySelector("shreddit-post")?.getAttribute("post-title") ?? undefined);
    expect(map.reactions[1]!.setup).toBeTruthy();
    expect(map.reactions.every((r) => typeof r.score === "number")).toBe(true);
  });

  it("gives one reaction per picture, never a parent's picture for its reply's", () => {
    load("comments-giphy-pics.html");
    const { reactions } = mapThread(document);
    expect(new Set(reactions.map((r) => r.media.element)).size).toBe(reactions.length);
    for (const r of reactions) expect(r.owner.getAttribute("thingid")).toBe(r.id);
  });

  it("tells a video from a picture and counts what is loaded and what is still closed", () => {
    load("comments-image-iaf.html");
    const map = mapThread(document);
    expect(map.reactions.map((r) => r.kind).sort()).toEqual(["picture", "video"]);
    expect(map.loaded).toBe(document.querySelectorAll("shreddit-comment").length);
    expect(map.closed).toBe(document.querySelectorAll('faceplate-partial[src*="/more-comments/"]').length);
    expect(map.closed).toBeGreaterThan(0);
  });
});
