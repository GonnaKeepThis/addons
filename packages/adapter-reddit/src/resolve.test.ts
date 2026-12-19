import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mergeContext, originalsFromThread, rereadContext, rereadThread, resolveCandidate } from "./resolve";
import type { ThreadJson } from "./thread";

const thread: ThreadJson = [
  {
    kind: "Listing",
    data: {
      children: [
        {
          kind: "t3",
          data: {
            id: "p1",
            title: "Filmări personale",
            subreddit: "AsaCumEramOdata",
            permalink: "/r/AsaCumEramOdata/comments/p1/x/",
            gallery_data: { items: [{ media_id: "aaa111", caption: "Ceaușescu la vânătoare" }] },
            media_metadata: { aaa111: { status: "valid", e: "AnimatedImage", m: "image/gif", s: { gif: "https://preview.redd.it/aaa111.gif" } } },
          },
        },
      ],
    },
  },
  { kind: "Listing", data: { children: [{ kind: "t1", data: { id: "c1", body: "Nea Nicu cu bâta", score: 50 } }] } },
];

describe("rereadContext", () => {
  it("reads the thread again and picks the saved picture's caption", async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(thread));
    }) as unknown as typeof fetch;
    const context = await rereadContext(
      { permalink: "https://www.reddit.com/r/AsaCumEramOdata/comments/p1/x/", originalMediaUrl: "https://i.redd.it/aaa111.gif" },
      fetchFn,
    );
    expect(urls[0]).toBe("https://www.reddit.com/r/AsaCumEramOdata/comments/p1/x.json?raw_json=1&context=3");
    expect(context).toMatchObject({ postTitle: "Filmări personale", mediaText: "Ceaușescu la vânătoare", replies: ["Nea Nicu cu bâta"] });
  });

  it("says when the community is one only invited people see", async () => {
    const typed = (type: string | undefined) => {
      const copy = structuredClone(thread) as ThreadJson;
      if (type) copy[0].data.children[0]!.data.subreddit_type = type;
      return (async () => new Response(JSON.stringify(copy))) as unknown as typeof fetch;
    };
    const source = { permalink: "https://www.reddit.com/r/AsaCumEramOdata/comments/p1/x/" };
    expect((await rereadThread(source, typed("private")))?.closed).toBe(true);
    expect((await rereadThread(source, typed("employees_only")))?.closed).toBe(true);
    expect((await rereadThread(source, typed("public")))?.closed).toBe(false);
    // Anyone can read a restricted community; only posting is limited.
    expect((await rereadThread(source, typed("restricted")))?.closed).toBe(false);
    expect((await rereadThread(source, typed("user")))?.closed).toBe(false);
    // Reddit did not say: not known, which is not the same as open.
    expect(await rereadThread(source, typed(undefined))).not.toHaveProperty("closed");
  });

  it("gives up quietly when the thread cannot be read", async () => {
    const forbidden = (async () => new Response("", { status: 403 })) as unknown as typeof fetch;
    expect(await rereadContext({ permalink: "https://www.reddit.com/r/a/comments/p1/x/" }, forbidden)).toBeUndefined();
    expect(await rereadContext({ permalink: "https://example.com/x" }, forbidden)).toBeUndefined();
  });
});

describe("mergeContext", () => {
  it("takes what the thread says now and keeps what was deleted since", () => {
    const merged = mergeContext(
      { postTitle: "old", caption: "kept", replies: ["gone later", "both"], score: 1 },
      { postTitle: "new", replies: ["both", "new one", "another"], score: 9 },
    );
    expect(merged).toEqual({ postTitle: "new", caption: "kept", replies: ["both", "new one", "another", "gone later"], score: 9 });
    const many = Array.from({ length: 12 }, (_, i) => `r${i}`);
    expect(mergeContext({ replies: many }, { replies: ["x"] }).replies).toHaveLength(10);
  });
});

describe("originalsFromThread", () => {
  const recorded = (name: string) =>
    (async () => new Response(readFileSync(new URL(`../fixtures/recorded/${name}`, import.meta.url), "utf8"))) as unknown as typeof fetch;

  it("names the Giphy GIF behind Reddit's proxied copy", async () => {
    const urls = await originalsFromThread(
      {
        permalink: "https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/19t8gezodm5k5/",
        originalMediaUrl: "https://external-preview.redd.it/_F1A2fdFMWQp06BuoTKRn9meAR8ESACSwobFXYanfew.gif?auto=webp&s=cc3d",
      },
      recorded("thread-giphy.json"),
    );
    expect(urls).toEqual(["https://i.giphy.com/VFZDuY0nePXry.gif"]);
  });

  it("names the i.redd.it file behind a preview", async () => {
    const urls = await originalsFromThread(
      {
        permalink: "https://www.reddit.com/r/gifs/comments/1y4rgbg/yall_asked_for_it/19t5ukj5edsbo/",
        originalMediaUrl: "https://preview.redd.it/j5ztppmc8q3i1.gif?width=640&crop=smart&format=png8&s=cf4e",
      },
      recorded("thread-reddit-gif.json"),
    );
    expect(urls[0]).toBe("https://i.redd.it/j5ztppmc8q3i1.gif");
  });

  it("is empty when Reddit refuses the thread (logged out)", async () => {
    const refused = (async () => new Response("blocked", { status: 403 })) as unknown as typeof fetch;
    const urls = await originalsFromThread(
      { permalink: "https://www.reddit.com/r/pics/comments/1y6a3t6/x/19t8gezodm5k5/", originalMediaUrl: "https://external-preview.redd.it/a.gif?s=1" },
      refused,
    );
    expect(urls).toEqual([]);
  });

  it("takes a link post's own URL", async () => {
    const link: ThreadJson = [
      { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "p2", title: "t", subreddit: "gifs", permalink: "/r/gifs/comments/p2/t/", url: "https://giphy.com/gifs/dance-AbC123" } }] } },
      { kind: "Listing", data: { children: [] } },
    ];
    const urls = await originalsFromThread(
      { permalink: "https://www.reddit.com/r/gifs/comments/p2/t/", originalMediaUrl: "https://external-preview.redd.it/zzz.gif?s=1" },
      (async () => new Response(JSON.stringify(link))) as unknown as typeof fetch,
    );
    expect(urls).toEqual(["https://i.giphy.com/AbC123.gif"]);
  });
});
