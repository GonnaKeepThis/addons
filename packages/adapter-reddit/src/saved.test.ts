import { describe, expect, it } from "vitest";
import { itemFromThread, nameFromPermalink, permalinksFromCsv, readSavedPage, savedUrl, usernameFrom } from "./saved";

const listing = (children: unknown[], after: string | null = null) => ({ kind: "Listing", data: { after, children } });
const post = (data: Record<string, unknown>) => ({
  kind: "t3",
  data: { id: "p1", name: "t3_p1", title: "When the build passes", subreddit: "reactiongifs", permalink: "/r/reactiongifs/comments/p1/when/", author: "someone", score: 42, ...data },
});

describe("saved list", () => {
  it("builds page addresses and reads who is signed in", () => {
    expect(savedUrl("some_one")).toBe("https://www.reddit.com/user/some_one/saved.json?limit=100&raw_json=1");
    expect(savedUrl("a", "t3_x", 25)).toContain("limit=25&raw_json=1&after=t3_x");
    expect(usernameFrom({ data: { name: "some_one" } })).toBe("some_one");
    expect(usernameFrom({ name: "Mixed-Case_9" })).toBe("Mixed-Case_9");
    expect(usernameFrom({})).toBeUndefined();
    expect(usernameFrom({ data: { name: "../evil" } })).toBeUndefined();
  });

  it("reads an image post (the shape seen live)", () => {
    const page = readSavedPage(listing([post({ url: "https://i.redd.it/abc.jpeg", post_hint: "image", is_video: false, preview: { images: [{ source: { url: "https://preview.redd.it/abc.jpeg?s=1" } }] } })], "t3_p1"));
    expect(page.after).toBe("t3_p1");
    expect(page.items).toHaveLength(1);
    const [item] = page.items;
    expect(item).toMatchObject({
      kind: "post",
      name: "t3_p1",
      permalink: "https://www.reddit.com/r/reactiongifs/comments/p1/when/",
      subreddit: "reactiongifs",
      author: "someone",
      nsfw: false,
      context: { postTitle: "When the build passes", score: 42, replies: [] },
      media: [{ url: "https://i.redd.it/abc.jpeg", kind: "image", alternatives: [] }],
    });
    expect(item!.empty).toBeUndefined();
  });

  it("brings every picture of a gallery, in gallery order, with captions; Giphy is left to its own permission", () => {
    const [item] = readSavedPage(
      listing([
        post({
          is_gallery: true,
          url: "https://www.reddit.com/gallery/p1",
          gallery_data: { items: [{ media_id: "bbb", caption: " second  one " }, { media_id: "aaa" }] },
          media_metadata: {
            aaa: { status: "valid", e: "Image", m: "image/png", s: { u: "https://preview.redd.it/aaa.png?s=1", x: 10, y: 10 } },
            bbb: { status: "valid", e: "AnimatedImage", m: "image/gif", s: { gif: "https://preview.redd.it/bbb.gif?s=1", mp4: "https://preview.redd.it/bbb.gif?format=mp4" } },
            "giphy|xyz": { status: "invalid" },
          },
        }),
      ]),
    ).items;
    expect(item!.media.map((m) => [m.url, m.kind, m.caption])).toEqual([
      ["https://i.redd.it/bbb.gif", "animated", "second one"],
      ["https://i.redd.it/aaa.png", "image", undefined],
    ]);
  });

  it("takes a Reddit video's picture track, and Reddit's copy of a linked GIF", () => {
    const [video, linked] = readSavedPage(
      listing([
        post({ is_video: true, url: "https://v.redd.it/vid1", secure_media: { reddit_video: { fallback_url: "https://v.redd.it/vid1/CMAF_720.mp4?source=fallback" } } }),
        post({
          name: "t3_p2",
          url: "https://i.imgur.com/x.gifv",
          post_hint: "link",
          preview: {
            images: [{ source: { url: "https://external-preview.redd.it/x.jpg" }, variants: { gif: { source: { url: "https://external-preview.redd.it/x.gif?s=2" } }, mp4: { source: { url: "https://external-preview.redd.it/x.gif?format=mp4" } } } }],
            reddit_video_preview: { fallback_url: "https://v.redd.it/prev/DASH_480.mp4" },
          },
        }),
      ]),
    ).items;
    expect(video!.media[0]).toMatchObject({ kind: "video", url: "https://v.redd.it/vid1/CMAF_720.mp4?source=fallback" });
    expect(video!.media[0]!.alternatives).toContain("https://v.redd.it/vid1/CMAF_480.mp4");
    expect(linked!.media[0]).toEqual({ kind: "animated", url: "https://external-preview.redd.it/x.gif?s=2", alternatives: ["https://external-preview.redd.it/x.gif?format=mp4"] });
  });

  it("follows a crosspost to its original's media", () => {
    const [item] = readSavedPage(
      listing([post({ url: "/r/other/comments/o1/x/", crosspost_parent_list: [{ id: "o1", title: "x", subreddit: "other", permalink: "/r/other/comments/o1/x/", url: "https://i.redd.it/orig.gif", post_hint: "image" }] })]),
    ).items;
    expect(item!.media).toEqual([{ url: "https://i.redd.it/orig.gif", alternatives: [], kind: "animated" }]);
    expect(item!.subreddit).toBe("reactiongifs");
  });

  it("says why a saved item has nothing to bring", () => {
    const items = readSavedPage(
      listing([
        post({ name: "t3_a", is_self: true, url: "https://www.reddit.com/r/x/comments/a/", selftext: "just words" }),
        post({ name: "t3_b", removed_by_category: "moderator", url: "https://i.redd.it/gone.jpg" }),
        post({ name: "t3_c", url: "https://example.com/article", post_hint: "link" }),
        { kind: "t1", data: { id: "c9", name: "t1_c9", body: "[deleted]", permalink: "/r/x/comments/a/t/c9/" } },
        { kind: "more", data: {} },
      ]),
    ).items;
    expect(items.map((i) => i.empty)).toEqual(["text", "gone", "elsewhere", "gone"]);
    expect(items[0]!.context.caption).toBe("just words");
    expect(items[2]!.link).toBe("https://example.com/article");
  });

  it("reads a saved comment with a GIF: the thread's title, the comment's own words", () => {
    const [item] = readSavedPage(
      listing([
        {
          kind: "t1",
          data: {
            id: "c1",
            name: "t1_c1",
            body: "this is me every monday ![gif](ccc)",
            author: "replier",
            score: 7,
            subreddit: "funny",
            link_title: "Mondays",
            permalink: "/r/funny/comments/p9/mondays/c1/",
            media_metadata: { ccc: { status: "valid", e: "AnimatedImage", m: "image/gif", s: { gif: "https://preview.redd.it/ccc.gif?s=3" } } },
          },
        },
        { kind: "t1", data: { id: "c2", body: "look https://i.redd.it/zzz.png", permalink: "/r/funny/comments/p9/mondays/c2/" } },
      ]),
    ).items;
    expect(item).toMatchObject({
      kind: "comment",
      permalink: "https://www.reddit.com/r/funny/comments/p9/mondays/c1/",
      subreddit: "funny",
      author: "replier",
      context: { postTitle: "Mondays", caption: "this is me every monday", score: 7 },
      media: [{ url: "https://i.redd.it/ccc.gif", kind: "animated" }],
    });
    const second = readSavedPage(listing([{ kind: "t1", data: { id: "c2", body: "look https://i.redd.it/zzz.png", permalink: "/r/x/comments/p/t/c2/" } }])).items[0];
    expect(second!.media).toEqual([{ url: "https://i.redd.it/zzz.png", alternatives: [], kind: "image" }]);
  });

  it("reads links out of the data request's CSV", () => {
    const csv = "id,permalink\nabc,https://www.reddit.com/r/x/comments/abc/t/\ndef,http://reddit.com/r/y/comments/def/u/\nabc,https://www.reddit.com/r/x/comments/abc/t/\n";
    expect(permalinksFromCsv(csv)).toEqual(["https://www.reddit.com/r/x/comments/abc/t/", "https://reddit.com/r/y/comments/def/u/"]);
  });
});


describe("links from Reddit's data request", () => {
  it("names the post or comment a permalink points at", () => {
    expect(nameFromPermalink("https://www.reddit.com/r/x/comments/AbC12/title/")).toBe("t3_abc12");
    expect(nameFromPermalink("https://www.reddit.com/r/x/comments/abc12/title/def34/")).toBe("t1_def34");
    expect(nameFromPermalink("https://www.reddit.com/r/x/")).toBeUndefined();
  });

  it("reads the post, or the saved comment deep in its thread", () => {
    const thread = [
      { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "p1", name: "t3_p1", title: "Mondays", subreddit: "funny", permalink: "/r/funny/comments/p1/mondays/", url: "https://i.redd.it/p.png", post_hint: "image" } }] } },
      {
        kind: "Listing",
        data: {
          children: [
            {
              kind: "t1",
              data: {
                id: "c1",
                body: "top",
                replies: { kind: "Listing", data: { children: [{ kind: "t1", data: { id: "c2", body: "me ![gif](g1)", permalink: "/r/funny/comments/p1/mondays/c2/", media_metadata: { g1: { status: "valid", e: "AnimatedImage", m: "image/gif", s: { gif: "https://preview.redd.it/g1.gif" } } } } }] } },
              },
            },
          ],
        },
      },
    ];
    expect(itemFromThread(thread, "https://www.reddit.com/r/funny/comments/p1/mondays/")).toMatchObject({ kind: "post", name: "t3_p1", media: [{ url: "https://i.redd.it/p.png" }] });
    expect(itemFromThread(thread, "https://www.reddit.com/r/funny/comments/p1/mondays/c2/")).toMatchObject({
      kind: "comment",
      name: "t1_c2",
      subreddit: "funny",
      context: { postTitle: "Mondays", caption: "me" },
      media: [{ url: "https://i.redd.it/g1.gif", kind: "animated" }],
    });
    expect(itemFromThread(thread, "https://www.reddit.com/r/funny/comments/p1/mondays/zz/")).toBeUndefined();
  });
});
