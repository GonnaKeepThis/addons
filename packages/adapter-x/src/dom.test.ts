// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { count, findMedia, photoOriginal, resolveCandidate } from "./dom";

const post = (id: string, handle: string, text: string, media = "") => `
<div data-testid="cellInnerDiv"><article data-testid="tweet">
  <div data-testid="User-Name"><a href="/${handle}">${handle}</a><a href="/${handle}/status/${id}"><time datetime="2026-12-01T00:00:00Z">1h</time></a></div>
  <img src="https://pbs.twimg.com/profile_images/1/a_normal.jpg" alt="">
  <div data-testid="tweetText">${text}</div>
  ${media}
  <button data-testid="like"><span>1.2K</span></button>
</article></div>`;

describe("x", () => {
  it("maps photos to their uploaded file", () => {
    expect(photoOriginal("https://pbs.twimg.com/media/GabcXYZ?format=jpg&name=small")).toBe("https://pbs.twimg.com/media/GabcXYZ?format=jpg&name=orig");
    expect(photoOriginal("https://pbs.twimg.com/media/GabcXYZ?format=webp&name=360x360")).toBe("https://pbs.twimg.com/media/GabcXYZ?format=jpg&name=orig");
    expect(photoOriginal("https://pbs.twimg.com/profile_images/1/a.jpg")).toBeUndefined();
    expect(count("1.2K")).toBe(1200);
  });

  it("offers photos and GIFs, not avatars or streamed videos, with the conversation", () => {
    document.body.innerHTML = `<section>
      ${post("10", "alice", "hot take: tabs")}
      ${post("11", "bob", "", `<div data-testid="tweetPhoto"><img alt="Image" src="https://pbs.twimg.com/media/Gphoto?format=jpg&name=small"></div>`)}
      ${post("12", "cy", "same", `<div data-testid="videoPlayer"><video src="https://video.twimg.com/tweet_video/Ggif.mp4" poster="https://pbs.twimg.com/tweet_video_thumb/Ggif.jpg"></video></div>`)}
      ${post("13", "dee", "vid", `<div data-testid="videoPlayer"><video src="blob:https://x.com/abc"></video></div>`)}
    </section>`;
    const found = findMedia(document);
    expect(found.map((c) => c.url)).toEqual(["https://pbs.twimg.com/media/Gphoto?format=jpg&name=small", "https://video.twimg.com/tweet_video/Ggif.mp4"]);
    const r = resolveCandidate(found[0]!, "https://x.com/alice/status/10");
    expect(r.source).toEqual({ site: "x", permalink: "https://x.com/bob/status/11", originalMediaUrl: "https://pbs.twimg.com/media/Gphoto?format=jpg&name=orig", author: "bob", nsfw: false });
    expect(r.context.parentText).toBe("hot take: tabs");
    expect(r.context.replies).toEqual(["same", "vid"]);
    expect(r.context.score).toBe(1200);
    // On a feed, neighbours are strangers.
    expect(resolveCandidate(found[1]!, "https://x.com/home").context.parentText).toBeUndefined();
  });
});

describe("x signed out", () => {
  it("finds photos in the bare articles X serves without a login", () => {
    document.body.innerHTML = `<article class="flex flex-col gap-1"><div role="link">
      <a href="/NASA">NASA</a><div lang="en">Hubble sees a galaxy</div>
      <div data-slot="xds-context-menu-trigger"><img class="h-full w-full object-cover" width="1080" height="1350" alt="A galaxy" src="https://pbs.twimg.com/media/Gnasa?format=jpg&name=small"></div>
      <a href="/NASA/status/777/photo/1">photo</a>
      <img src="https://pbs.twimg.com/profile_banners/1/2/600x200">
    </div></article>`;
    const found = findMedia(document);
    expect(found).toHaveLength(1);
    const r = resolveCandidate(found[0]!, "https://x.com/NASA");
    expect(r.source.permalink).toBe("https://x.com/NASA/status/777");
    expect(r.source.author).toBe("NASA");
    expect(r.context.mediaText).toBe("A galaxy");
    expect(r.context.caption).toBe("Hubble sees a galaxy");
  });
});
