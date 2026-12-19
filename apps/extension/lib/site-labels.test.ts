import { describe, expect, it } from "vitest";
import { authorLabel, hasPage, placeLabel, threadWord } from "./site-labels";

describe("site labels", () => {
  it("names places and people the way each site does", () => {
    expect(placeLabel({ site: "reddit", community: "funny" })).toBe("r/funny");
    expect(placeLabel({ site: "bluesky" })).toBe("Bluesky");
    expect(placeLabel({ site: "example.com" })).toBe("example.com");
    expect(authorLabel({ site: "reddit", author: "x" })).toBe("u/x");
    expect(authorLabel({ site: "bluesky", author: "a.bsky.social" })).toBe("@a.bsky.social");
    expect(authorLabel({ site: "example.com" })).toBeUndefined();
    expect(placeLabel({ site: "web", community: "imgur.com" })).toBe("imgur.com");
    expect(placeLabel({ site: "web" })).toBe("the web");
    expect(placeLabel({ site: "import", community: "reactions/yes" })).toBe("📁 reactions/yes");
    expect(threadWord({ site: "web" })).toBe("page");
    expect(threadWord({ site: "reddit" })).toBe("thread");
    expect(hasPage({ site: "import", permalink: "file:///reactions/yes.gif" })).toBe(false);
  });
});
