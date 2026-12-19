import { describe, expect, it } from "vitest";
import { parsePermalink, redditAdapter } from "./index";

describe("parsePermalink", () => {
  it("parses a post permalink", () => {
    expect(parsePermalink("https://www.reddit.com/r/pics/comments/1abc2d/some_title/")).toEqual({
      subreddit: "pics",
      postId: "1abc2d",
    });
  });

  it("parses a comment permalink", () => {
    expect(
      parsePermalink("https://old.reddit.com/r/pics/comments/1abc2d/some_title/k9xyz1/"),
    ).toEqual({ subreddit: "pics", postId: "1abc2d", commentId: "k9xyz1" });
  });

  it("parses new Reddit's comment permalink", () => {
    expect(parsePermalink("https://www.reddit.com/r/pics/comments/1abc2d/comment/k9xyz1/")).toEqual({
      subreddit: "pics",
      postId: "1abc2d",
      commentId: "k9xyz1",
    });
  });

  it("ignores other sites and non-thread pages", () => {
    expect(parsePermalink("https://example.com/r/pics/comments/1abc2d/x/")).toBeUndefined();
    expect(parsePermalink("https://notreddit.com/r/pics/comments/1abc2d/x/")).toBeUndefined();
    expect(parsePermalink("https://www.reddit.com/r/pics/")).toBeUndefined();
    expect(parsePermalink("not a url")).toBeUndefined();
  });
});

describe("redditAdapter", () => {
  it("identifies itself", () => {
    expect(redditAdapter.site).toBe("reddit");
  });
});
