import { describe, expect, it } from "vitest";
import { makerUrlFor } from "./maker-menu";

describe("makerUrlFor", () => {
  it("downloads plain files, opens Reddit posts, and explains streams", () => {
    expect(makerUrlFor({ srcUrl: "https://x.com/a.mp4", pageUrl: "https://x.com/p" })).toBe("/maker.html?url=https%3A%2F%2Fx.com%2Fa.mp4&page=https%3A%2F%2Fx.com%2Fp");
    expect(makerUrlFor({ srcUrl: "blob:https://www.reddit.com/123", pageUrl: "https://www.reddit.com/r/a/comments/b1/c/" })).toBe(
      "/maker.html?url=https%3A%2F%2Fwww.reddit.com%2Fr%2Fa%2Fcomments%2Fb1%2Fc%2F",
    );
    expect(makerUrlFor({ srcUrl: "blob:https://www.youtube.com/9", pageUrl: "https://www.youtube.com/watch?v=x" })).toContain("unsupported=stream");
  });
});
