import { describe, expect, it } from "vitest";
import { fetchForMaker } from "./maker-fetch";

const mp4 = () => new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: "video/mp4" });

function fakeFetch(routes: Record<string, () => Response>) {
  const seen: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const hit = routes[url];
    return hit ? hit() : new Response("nope", { status: 404 });
  }) as typeof fetch;
  return { fn, seen };
}

const thread = [
  {
    data: {
      children: [
        {
          kind: "t3",
          data: {
            id: "abc",
            title: "Ceaușescu la balcon",
            subreddit: "AsaCumEramOdata",
            author: "someone",
            permalink: "/r/AsaCumEramOdata/comments/abc/balcon/",
            secure_media: { reddit_video: { fallback_url: "https://v.redd.it/vid1/CMAF_720.mp4?source=fallback", hls_url: "https://v.redd.it/vid1/HLSPlaylist.m3u8" } },
          },
        },
      ],
    },
  },
  { data: { children: [] } },
];

describe("fetchForMaker", () => {
  it("gets a Reddit post's video with the post's context", async () => {
    const { fn, seen } = fakeFetch({
      "https://www.reddit.com/r/AsaCumEramOdata/comments/abc/balcon.json?raw_json=1&context=3": () => Response.json(thread),
      "https://v.redd.it/vid1/CMAF_720.mp4?source=fallback": () => new Response(mp4()),
    });
    const got = await fetchForMaker("https://www.reddit.com/r/AsaCumEramOdata/comments/abc/balcon/", undefined, fn);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.input.title).toBe("Ceaușescu la balcon");
    expect(got.input.source).toMatchObject({ site: "reddit", community: "AsaCumEramOdata", permalink: "https://www.reddit.com/r/AsaCumEramOdata/comments/abc/balcon/" });
    expect(got.input.context.postTitle).toBe("Ceaușescu la balcon");
    // The post's own file came first; the stream was not needed.
    expect(seen).not.toContain("https://v.redd.it/vid1/HLSPlaylist.m3u8");
  });

  it("prefers the file behind the HLS playlist, then guesses names for a bare v.redd.it link", async () => {
    const { fn } = fakeFetch({
      "https://v.redd.it/vid2/HLSPlaylist.m3u8": () => new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360\nHLS_360.m3u8\n"),
      "https://v.redd.it/vid2/HLS_360.m3u8": () => new Response('#EXTM3U\n#EXT-X-MAP:URI="CMAF_360.mp4"\n#EXTINF:4,\nCMAF_360.mp4\n'),
      "https://v.redd.it/vid2/CMAF_360.mp4": () => new Response(mp4()),
    });
    const got = await fetchForMaker("https://v.redd.it/vid2", undefined, fn);
    expect(got.ok && got.input.source.originalMediaUrl).toBe("https://v.redd.it/vid2/CMAF_360.mp4");
    const guessed = fakeFetch({ "https://v.redd.it/vid3/DASH_720.mp4": () => new Response(mp4()) });
    const g = await fetchForMaker("https://v.redd.it/vid3", undefined, guessed.fn);
    expect(g.ok && g.input.source.originalMediaUrl).toBe("https://v.redd.it/vid3/DASH_720.mp4");
  });

  it("downloads direct links, and asks for access when the site refuses", async () => {
    const { fn } = fakeFetch({ "https://media.example.com/a/clip.mp4": () => new Response(mp4()) });
    const got = await fetchForMaker("https://media.example.com/a/clip.mp4", "https://news.example.com/story", fn);
    expect(got.ok && got.input.source).toMatchObject({ site: "web", permalink: "https://news.example.com/story", community: "news.example.com" });
    const refusing = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    expect(await fetchForMaker("https://cdn.other.example/x.mp4", undefined, refusing)).toMatchObject({ ok: false, needsAccess: "https://cdn.other.example/*" });
    expect(await fetchForMaker("not a link")).toMatchObject({ ok: false });
  });
});
