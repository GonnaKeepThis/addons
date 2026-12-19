import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mediaRefs, readThread, type ThreadJson, threadJsonUrl, words } from "./thread";

// Thread JSON recorded logged in and scrubbed: see fixtures/recorded/README.md.
const recorded = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/recorded", name), "utf8")) as ThreadJson;

const PIE_TITLE = "I was in charge of decorating the pie.";

describe("readThread on recorded JSON", () => {
  it("reads a comment image nested under a Giphy comment", () => {
    const target = readThread(recorded("thread-image-reply.json"), "19t8k7zqm512c");
    expect(target?.permalink).toBe("https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/19t8k7zqm512c/");
    // The parent is only a GIF, so it has no words to keep.
    expect(target?.context).toEqual({ postTitle: PIE_TITLE, replies: [], score: 30 });
    expect(target?.media).toEqual([
      {
        id: "nupq1xny214i1",
        kind: "image",
        url: "https://i.redd.it/nupq1xny214i1.jpeg",
        alternatives: [expect.stringMatching(/^https:\/\/preview\.redd\.it\/nupq1xny214i1\.jpeg\?width=1282&format=pjpg/)],
        width: 1282,
        height: 1341,
        fromGiphy: false,
      },
    ]);
  });

  it("reads a Giphy comment's id although Reddit marks the entry invalid", () => {
    const json = recorded("thread-giphy.json");
    const meta = (json[1].data.children[0]!.data as { media_metadata: Record<string, unknown> }).media_metadata;
    expect(meta).toEqual({ "giphy|VFZDuY0nePXry": { status: "invalid" } });
    const target = readThread(json, "19t8gezodm5k5");
    expect(target?.context).toEqual({ postTitle: PIE_TITLE, parentText: PIE_TITLE, replies: [], score: 29 });
    expect(target?.media).toEqual([
      { id: "giphy|VFZDuY0nePXry", kind: "animated", url: "https://i.giphy.com/VFZDuY0nePXry.gif", alternatives: [], fromGiphy: true },
    ]);
  });

  it("reads a Reddit-hosted comment GIF with its parent's words and its reply", () => {
    const target = readThread(recorded("thread-reddit-gif.json"), "19t5ukj5edsbo");
    expect(target?.context).toEqual({
      postTitle: "Y’all asked for it",
      parentText: "But why can't I download gifs from reddit any more",
      replies: ["Thank you"],
      score: 7,
    });
    expect(target?.media[0]).toMatchObject({
      id: "j5ztppmc8q3i1",
      kind: "animated",
      url: "https://i.redd.it/j5ztppmc8q3i1.gif",
      fromGiphy: false,
    });
    // For GIFs Reddit's s.gif is the i.redd.it original itself; the MP4 stays as a fallback.
    expect(target?.media[0]?.alternatives).toEqual([expect.stringMatching(/^https:\/\/preview\.redd\.it\/j5ztppmc8q3i1\.gif\?.*format=mp4/)]);
  });

  it("reads an image post", () => {
    const target = readThread(recorded("thread-image-reply.json"));
    expect(target?.media).toEqual([
      { id: "1y6a3t6", kind: "image", url: "https://i.redd.it/nxmlbbl1h04i1.jpeg", alternatives: [], fromGiphy: false },
    ]);
    expect(target?.context.postTitle).toBe(PIE_TITLE);
    expect(target?.nsfw).toBe(false);
  });

  it("returns undefined for a comment that is not in the JSON", () => {
    expect(readThread(recorded("thread-giphy.json"), "nope")).toBeUndefined();
  });
});

describe("words", () => {
  it.each([
    ["![gif](giphy|VFZDuY0nePXry)", undefined],
    ["https://i.redd.it/j5ztppmc8q3i1.gif\n\n", undefined],
    ["But why can't I download gifs\n\n![gif](giphy|Y48KvUnP7r7aIfugnO)", "But why can't I download gifs"],
    ["[deleted]", undefined],
  ])("keeps only the words of %j", (body, expected) => {
    expect(words(body)).toBe(expected);
  });
});

describe("mediaRefs", () => {
  it("skips Reddit-hosted entries that are not valid", () => {
    expect(mediaRefs({ abc: { status: "failed", s: { u: "https://x" } } })).toEqual([]);
  });
});

describe("threadJsonUrl", () => {
  it("builds a raw JSON URL on www.reddit.com", () => {
    expect(threadJsonUrl("https://old.reddit.com/r/pics/comments/p1/my_cat/c2/?utm=x")).toBe(
      "https://www.reddit.com/r/pics/comments/p1/my_cat/c2.json?raw_json=1&context=3",
    );
  });
});

describe("readThread: the NSFW mark", () => {
  const thread = (): ThreadJson => [
    { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "p1", title: "Not for work", subreddit: "pics", permalink: "/r/pics/comments/p1/x/", over_18: true, url: "https://i.redd.it/abc.jpeg", post_hint: "image" } }] } },
    { kind: "Listing", data: { children: [{ kind: "t1", data: { id: "c1", body: "lol", score: 3 } }] } },
  ] as ThreadJson;

  it("marks the post's own picture", () => {
    expect(readThread(thread())?.nsfw).toBe(true);
  });

  it("does not hand the post's mark to a picture in a comment under it", () => {
    expect(readThread(thread(), "c1")?.nsfw).toBe(false);
  });
});

describe("readThread: what a post says about its own media", () => {
  const comment = (id: string, body: string, score: number) => ({ kind: "t1", data: { id, body, score } });
  const gallery: ThreadJson = [
    {
      kind: "Listing",
      data: {
        children: [
          {
            kind: "t3",
            data: {
              id: "p1",
              title: "Filmări personale ale unor înalți demnitari",
              subreddit: "AsaCumEramOdata",
              permalink: "/r/AsaCumEramOdata/comments/p1/x/",
              selftext: "Arhiva  familiei, anii '80",
              is_gallery: true,
              gallery_data: { items: [{ media_id: "aaa111", caption: "Ceaușescu la vânătoare" }, { media_id: "bbb222" }] },
              media_metadata: {
                aaa111: { status: "valid", e: "AnimatedImage", m: "image/gif", s: { gif: "https://preview.redd.it/aaa111.gif" } },
                bbb222: { status: "valid", e: "Image", m: "image/jpeg", s: { u: "https://preview.redd.it/bbb222.jpeg" } },
              },
            },
          },
        ],
      },
    },
    { kind: "Listing", data: { children: Array.from({ length: 12 }, (_, i) => comment(`c${i}`, `comment ${i}`, 100 - i)) } },
  ];

  it("keeps the post text, each picture's gallery caption and up to ten top-level comments", () => {
    const target = readThread(gallery);
    expect(target?.context.caption).toBe("Arhiva familiei, anii '80");
    expect(target?.context.replies).toHaveLength(10);
    expect(target?.context.replies[0]).toBe("comment 0");
    expect(target?.media.find((m) => m.id === "aaa111")?.caption).toBe("Ceaușescu la vânătoare");
    expect(target?.media.find((m) => m.id === "bbb222")?.caption).toBeUndefined();
  });
});

describe("readThread: the chain above a kept reply", () => {
  const c = (id: string, body: string, replies: unknown[] = []) => ({
    kind: "t1",
    data: { id, body, score: 1, replies: replies.length ? { kind: "Listing", data: { children: replies } } : "" },
  });
  const thread: ThreadJson = [
    {
      kind: "Listing",
      data: {
        children: [
          {
            kind: "t3",
            data: { id: "p1", title: "Our release went fine", subreddit: "ProgrammerHumor", permalink: "/r/ProgrammerHumor/comments/p1/x/", selftext: "Friday deploy, no tests", link_flair_text: " Meme " },
          },
        ],
      },
    },
    {
      kind: "Listing",
      data: { children: [c("a", "Who approved this?", [c("b", "![img](emote|x)", [c("c", "The intern, obviously", [c("d", "lol", [c("e", "![gif](giphy|abc)", [c("f", "perfect")])])])])])] },
    },
  ];

  it("keeps the answered comment, the ones above it with words, the post text and the flair", () => {
    const target = readThread(thread, "e");
    expect(target?.context.parentText).toBe("lol");
    // "b" is only a picture: skipped, so the two above with words are c and a.
    expect(target?.context.above).toEqual(["The intern, obviously", "Who approved this?"]);
    expect(target?.context.postText).toBe("Friday deploy, no tests");
    expect(target?.context.flair).toBe("Meme");
    expect(target?.context.replies).toEqual(["perfect"]);
  });

  it("has nothing above a top-level comment", () => {
    const target = readThread(thread, "a");
    expect(target?.context.parentText).toBe("Our release went fine");
    expect(target?.context.above).toBeUndefined();
  });
});
