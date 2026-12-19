// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { candidateFor, contextFromDom, findMedia, locate, mediaIdFromUrl, originalFromDom, previewToOriginal } from "./dom";
import { resolveCandidate } from "./resolve";

// Scrubbed outerHTML of real pages: see fixtures/recorded/README.md.
const load = (name: string) => {
  document.body.innerHTML = readFileSync(join(import.meta.dirname, "../fixtures/recorded", name), "utf8");
};
const pathOf = (url: string) => new URL(url).hostname + new URL(url).pathname;
const comment = (id: string) => document.querySelector(`shreddit-comment[thingid="${id}"]`)!;

const IAF = "https://www.reddit.com/r/interestingasfuck/comments/1y6e209/kids_today_will_never_understand_how_iconic_this/";
const PICS = "https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/";

const blocked = (async () => new Response("<html>blocked</html>", { status: 403, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;

describe("post media", () => {
  it("finds the image of an image post and skips the backdrop and the community icon", () => {
    load("post-image-funny.html");
    const media = findMedia(document);
    expect(media.map((m) => [m.element.id, pathOf(m.url)])).toEqual([
      ["post-image", "preview.redd.it/no-one-love-you-v0-eksnu921pz3i1.jpeg"],
    ]);
    expect(originalFromDom(media[0]!)).toBe("https://i.redd.it/eksnu921pz3i1.jpeg");
  });

  it("finds a GIF post's player and saves the GIF the post links to", () => {
    load("post-gif-gifs.html");
    const [gif] = findMedia(document).filter((m) => m.element.closest("shreddit-post"));
    expect(gif!.element.tagName).toBe("SHREDDIT-PLAYER");
    expect(originalFromDom(gif!)).toBe("https://i.redd.it/ru800tp69j3i1.gif");
  });
});

describe("comment media", () => {
  it("finds a comment image and maps the preview to i.redd.it without the title slug", () => {
    load("comments-image-iaf.html");
    const [image] = findMedia(comment("t1_19t8s84kyhu91"));
    expect(pathOf(image!.url)).toBe("preview.redd.it/kids-today-will-never-understand-how-iconic-this-trend-was-v0-r3ywso9zy14i1.jpeg");
    expect(originalFromDom(image!)).toBe("https://i.redd.it/r3ywso9zy14i1.jpeg");
  });

  it("names a streamed comment video by its own v.redd.it asset, not the post", () => {
    load("comments-image-iaf.html");
    const [video] = findMedia(comment("t1_19t8u7n7ccjfl"));
    expect(video!.element.tagName).toBe("SHREDDIT-PLAYER");
    expect(video).toMatchObject({ url: "https://v.redd.it/dcy63cvw624i1", video: true });
  });

  it("names the post's streamed video by its v.redd.it id", () => {
    load("comments-image-iaf.html");
    const player = document.querySelector('shreddit-player[post-type="video"]')!;
    expect(candidateFor(player)).toMatchObject({ url: "https://v.redd.it/xgyd72nue14i1", video: true });
  });

  it("saves a Giphy comment as the full GIF its link points to, not the player's MP4", () => {
    load("comments-giphy-pics.html");
    const [gif] = findMedia(comment("t1_19t8fit31tpd1"));
    expect(gif!.element.tagName).toBe("SHREDDIT-PLAYER");
    expect(gif!.url).toMatch(/^https:\/\/external-preview\.redd\.it\/bfMUa2s29NT_LOsFaiFkrXz3UQHcTEqoLfXu9lOXXbg\.gif\?auto=webp&s=/);
    // Signed previews cannot be rewritten; the URL is kept as is.
    expect(originalFromDom(gif!)).toBe(gif!.url);
  });

  it("maps the shadow <video> inside a player to the player", () => {
    load("comments-giphy-pics.html");
    const player = comment("t1_19t8fit31tpd1").querySelector("shreddit-player")!;
    const video = player.attachShadow({ mode: "open" }).appendChild(document.createElement("video"));
    expect(candidateFor(video)?.element).toBe(player);
  });

  it("attributes a nested reply's image to the reply, not its parent", () => {
    load("comments-giphy-pics.html");
    const img = comment("t1_19t8k7zqm512c").querySelector("[slot=comment] img")!;
    expect(locate(img, PICS)).toEqual({
      permalink: "https://www.reddit.com/r/pics/comments/1y6a3t6/comment/19t8k7zqm512c/",
      postId: "1y6a3t6",
      commentId: "19t8k7zqm512c",
    });
  });
});

describe("context from the page", () => {
  it("reads the post title, parent, replies and score of a comment", () => {
    load("comments-giphy-pics.html");
    const gif = comment("t1_19t8gl57jfgyo").querySelector("shreddit-player")!;
    const { context, author } = contextFromDom(gif);
    expect(context).toEqual({
      postTitle: "I was in charge of decorating the pie.",
      parentText: "I was in charge of decorating the pie.",
      replies: [],
      score: 61,
    });
    expect(author).toMatch(/^user\d+$/);
  });

  it("reads the top-level comments as replies to a post", () => {
    load("post-gif-gifs.html");
    const [gif] = findMedia(document.querySelector("shreddit-post")!);
    const { context } = contextFromDom(gif!.element);
    expect(context.postTitle).toBe("Looping trebuchet (OC)");
    expect(context.score).toBeGreaterThan(0);
  });

  it("keeps a post's own text with media in the post", () => {
    load("post-gif-gifs.html");
    const post = document.querySelector("shreddit-post")!;
    const body = document.createElement("div");
    body.setAttribute("slot", "text-body");
    body.innerHTML = "<p>Arhiva   familiei</p>";
    post.append(body);
    const [gif] = findMedia(post);
    expect(contextFromDom(gif!.element).context.caption).toBe("Arhiva familiei");
  });
});

describe("resolveCandidate", () => {
  it("keeps a streamed video named by its id, with the player's single files to try first", async () => {
    load("comments-image-iaf.html");
    const player = document.querySelector('shreddit-player[post-type="video"]')!;
    const resolved = await resolveCandidate(candidateFor(player)!, { fetch: blocked, pageUrl: IAF });
    expect(resolved.source.originalMediaUrl).toBe("https://v.redd.it/xgyd72nue14i1");
    // H.264 first, biggest up to 720 lines: plays everywhere.
    expect(resolved.files?.[0]).toMatch(/^https:\/\/packaged-media\.redd\.it\/xgyd72nue14i1\/pb\/m2-res_\d+p\.mp4/);
    expect(resolved.files!.length).toBeGreaterThan(1);

    // Signed in, the thread JSON loads: the post's own file is added once, not Reddit's guessed names.
    const json = [
      { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "1y6e209", title: "Kids today", subreddit: "interestingasfuck", permalink: "/r/interestingasfuck/comments/1y6e209/kids_today/", is_video: true, secure_media: { reddit_video: { fallback_url: "https://v.redd.it/xgyd72nue14i1/CMAF_480.mp4?source=fallback" } } } }] } },
      { kind: "Listing", data: { children: [] } },
    ];
    const signedIn = (async () => Response.json(json)) as unknown as typeof fetch;
    const full = await resolveCandidate(candidateFor(player)!, { fetch: signedIn, pageUrl: IAF });
    expect(full.files).toContain("https://v.redd.it/xgyd72nue14i1/CMAF_480.mp4?source=fallback");
    expect(full.files!.length).toBeLessThanOrEqual(12);
    expect(full.files!.some((f) => /DASH_|CMAF_720/.test(f))).toBe(false);

    const comment = await resolveCandidate(findMedia(document.querySelector('shreddit-comment[thingid="t1_19t8u7n7ccjfl"]')!)[0]!, { fetch: blocked, pageUrl: IAF });
    expect(comment.source.originalMediaUrl).toBe("https://v.redd.it/dcy63cvw624i1");
    // A comment's player offers no packaged files: its stream list is where the picture and the sound are found.
    expect(comment.files).toEqual([expect.stringMatching(/^https:\/\/v\.redd\.it\/link\/1y6e209\/asset\/dcy63cvw624i1\/HLSPlaylist\.m3u8\?/)]);
  });

  it("saves with the page's context when the thread JSON is blocked, as it is logged out", async () => {
    load("comments-image-iaf.html");
    const [image] = findMedia(comment("t1_19t8s84kyhu91"));
    const resolved = await resolveCandidate(image!, { fetch: blocked, pageUrl: IAF });
    expect(resolved.source).toMatchObject({
      site: "reddit",
      permalink: "https://www.reddit.com/r/interestingasfuck/comments/1y6e209/comment/19t8s84kyhu91/",
      originalMediaUrl: "https://i.redd.it/r3ywso9zy14i1.jpeg",
      community: "interestingasfuck",
    });
    expect(resolved.context.postTitle).toBe("Kids today will never understand how iconic this trend was");
    // Nobody is signed in: a visitor is shown only what everybody can see, so the place is known to be open.
    expect(resolved.source.closed).toBe(false);
  });

  it("leaves who can see the community unknown when someone is signed in and the thread is refused all the same, or Reddit cannot be reached", async () => {
    load("comments-image-iaf.html");
    const [image] = findMedia(comment("t1_19t8s84kyhu91"));
    const signedInRefused = (async (url: string | URL) =>
      String(url).includes("/api/me.json") ? Response.json({ data: { name: "somebody" } }) : new Response("", { status: 403 })) as unknown as typeof fetch;
    expect((await resolveCandidate(image!, { fetch: signedInRefused, pageUrl: IAF })).source).not.toHaveProperty("closed");
    const down = (async (url: string | URL) => {
      if (String(url).includes("/api/me.json")) throw new TypeError("Failed to fetch");
      return new Response("", { status: 403 });
    }) as unknown as typeof fetch;
    expect((await resolveCandidate(image!, { fetch: down, pageUrl: IAF })).source).not.toHaveProperty("closed");
    const busy = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect((await resolveCandidate(image!, { fetch: busy, pageUrl: IAF })).source).not.toHaveProperty("closed");
  });

  it("prefers the thread JSON's media and context when it loads", async () => {
    load("comments-image-iaf.html");
    const [image] = findMedia(comment("t1_19t8s84kyhu91"));
    // Authored in the listing shape: logged-out sessions cannot record the real JSON.
    const json = [
      { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "1y6e209", title: "Kids today", subreddit: "interestingasfuck", permalink: "/r/interestingasfuck/comments/1y6e209/kids_today/" } }] } },
      {
        kind: "Listing",
        data: {
          children: [
            {
              kind: "t1",
              data: {
                id: "19t8s84kyhu91",
                body: "![img](r3ywso9zy14i1)",
                score: 277,
                media_metadata: { r3ywso9zy14i1: { status: "valid", e: "Image", s: { u: "https://i.redd.it/r3ywso9zy14i1.jpeg", x: 860, y: 483 } } },
                replies: "",
              },
            },
          ],
        },
      },
    ];
    const calls: string[] = [];
    const jsonFetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify(json), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const resolved = await resolveCandidate(image!, { fetch: jsonFetch, pageUrl: IAF });
    expect(calls).toEqual(["https://www.reddit.com/r/interestingasfuck/comments/1y6e209/comment/19t8s84kyhu91.json?raw_json=1&context=3"]);
    expect(resolved.source.originalMediaUrl).toBe("https://i.redd.it/r3ywso9zy14i1.jpeg");
    expect(resolved.context).toEqual({ postTitle: "Kids today", parentText: "Kids today", replies: [], score: 277 });
  });
});

describe("resolveCandidate with recorded thread JSON", () => {
  it("takes the Giphy original from the JSON over the page's proxied copy", async () => {
    load("comments-giphy-pics.html");
    const [gif] = findMedia(comment("t1_19t8gl57jfgyo"));
    expect(gif!.url).toMatch(/^https:\/\/external-preview\.redd\.it\//);
    const json = readFileSync(join(import.meta.dirname, "../fixtures/recorded/thread-image-reply.json"), "utf8");
    const jsonFetch = (async () => new Response(json, { headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const resolved = await resolveCandidate(gif!, { fetch: jsonFetch, pageUrl: PICS });
    expect(resolved.source.originalMediaUrl).toBe("https://i.giphy.com/nWr4Se27LUVuZcuPq0.gif");
    expect(resolved.context.postTitle).toBe("I was in charge of decorating the pie.");
  });
});

describe("media ids and originals", () => {
  it.each([
    ["https://preview.redd.it/r3ywso9zy14i1.jpeg?width=860", "r3ywso9zy14i1"],
    ["https://preview.redd.it/kids-today-v0-r3ywso9zy14i1.jpeg?width=860", "r3ywso9zy14i1"],
  ])("reads %s", (url, id) => {
    expect(mediaIdFromUrl(url)).toBe(id);
  });

  it.each([
    ["https://preview.redd.it/ru800tp69j3i1.gif?width=800&format=mp4&s=x", "https://i.redd.it/ru800tp69j3i1.gif"],
    ["https://preview.redd.it/kids-today-v0-r3ywso9zy14i1.jpeg?width=860&s=x", "https://i.redd.it/r3ywso9zy14i1.jpeg"],
    ["https://external-preview.redd.it/abc.gif?auto=webp&s=x", "https://external-preview.redd.it/abc.gif?auto=webp&s=x"],
  ])("maps %s to its original", (preview, original) => {
    expect(previewToOriginal(preview)).toBe(original);
  });
});

describe("media viewer page", () => {
  const GIF = "https://external-preview.redd.it/4XflIO2RVGFkXJYqAXeauPgm3D7gjYJtmtYFdNYuWO0.gif?auto=webp&s=5d2aaccccd007545aa8048d3aa2b6d29510f8dbb";
  const at = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
  const viewer = `https://www.reddit.com/media?url=${encodeURIComponent(GIF)}`;

  it("keeps the file the viewer names, for its picture or player, and skips the header avatar", () => {
    at(viewer);
    document.body.innerHTML = `
      <header><img id="avatar" src="https://styles.redditmedia.com/t5_1/avatar.png" width="32" height="32"></header>
      <main><img id="shown" src="https://external-preview.redd.it/4XflIO2RVGFkXJYqAXeauPgm3D7gjYJtmtYFdNYuWO0.gif?auto=webp&amp;s=5d2a" width="480" height="360"></main>`;
    expect(candidateFor(document.getElementById("avatar")!)).toBeUndefined();
    const shown = candidateFor(document.getElementById("shown")!);
    expect(shown?.url).toBe(GIF);
    expect(findMedia(document).map((m) => m.element.id)).toEqual(["shown"]);

    document.body.innerHTML = `<video id="vid" src="https://packaged-media.redd.it/x.mp4" width="480" height="360"></video>`;
    expect(candidateFor(document.getElementById("vid")!)?.url).toBe(GIF);
  });

  it("saves from the viewer with the page as where it was found", async () => {
    at(viewer);
    document.body.innerHTML = `<img id="shown" src="${GIF}" width="480" height="360">`;
    const resolved = await resolveCandidate(candidateFor(document.getElementById("shown")!)!, { fetch: blocked, pageUrl: viewer });
    expect(resolved.source.originalMediaUrl).toBe(GIF);
    expect(resolved.source.permalink).toBe(viewer);
  });

  it("is only the viewer: other pages outside posts offer nothing", () => {
    at("https://www.reddit.com/r/pics/");
    document.body.innerHTML = `<img id="shown" src="${GIF}" width="480" height="360">`;
    expect(candidateFor(document.getElementById("shown")!)).toBeUndefined();
    at(`https://www.reddit.com/media?url=${encodeURIComponent("https://evil.example/x.gif")}`);
    expect(candidateFor(document.getElementById("shown")!)).toBeUndefined();
  });
});

describe("profile pictures", () => {
  it("an animated avatar in a comment's header is not media, whichever thumbs host serves it", () => {
    document.body.innerHTML =
      '<shreddit-comment thingid="t1_a" permalink="/r/memes/comments/1/comment/a/"><img src="https://b.thumbs.redditmedia.com/abc.gif"><img src="https://preview.redd.it/real.jpg"></shreddit-comment>';
    expect(findMedia(document).map((m) => new URL(m.url).hostname)).toEqual(["preview.redd.it"]);
  });
});

describe("old Reddit", () => {
  // Written from old Reddit's markup, not recorded: fixtures/written/README.md.
  const loadOld = () => {
    document.body.innerHTML = readFileSync(join(import.meta.dirname, "../fixtures/written/old-reddit-thread.html"), "utf8");
  };
  const OLD = "https://old.reddit.com/r/reactiongifs/comments/1abc2d/when_the_build_goes_green/";

  it("finds the picture in a post's expando and the GIF post's video, not the thumbnail", () => {
    loadOld();
    const media = findMedia(document);
    expect(media.map((m) => [m.element.tagName, pathOf(m.url)])).toEqual([
      ["IMG", "i.redd.it/k3ptw5s9x8y1.jpeg"],
      ["VIDEO", "i.redd.it/9gif99file.gif"],
    ]);
    expect(candidateFor(document.querySelector("a.thumbnail img")!)).toBeUndefined();
    expect(originalFromDom(media[0]!)).toBe("https://i.redd.it/k3ptw5s9x8y1.jpeg");
  });

  it("knows where a post is and what it says", () => {
    loadOld();
    const img = document.querySelector("img.preview")!;
    expect(locate(img, OLD)).toEqual({ permalink: "https://www.reddit.com/r/reactiongifs/comments/1abc2d/when_the_build_goes_green/", postId: "1abc2d" });
    const { context, author } = contextFromDom(img);
    expect(author).toBe("user1");
    expect(context.postTitle).toBe("When the build goes green on the first try");
    expect(context.score).toBe(512);
    // Top-level comments, best first.
    expect(context.replies).toEqual(["Screenshot it, it will not happen again", "Never happened to me once"]);
  });

  it("reads a comment's own words, its parent and its replies", () => {
    loadOld();
    const reply = document.querySelector('[data-fullname="t1_c2bbbb"] .md')!;
    expect(locate(reply, OLD)).toMatchObject({ postId: "1abc2d", commentId: "c2bbbb" });
    const { context } = contextFromDom(reply);
    expect(context.caption).toBe("Same, it is a myth");
    expect(context.parentText).toBe("Never happened to me once");
    const top = contextFromDom(document.querySelector('[data-fullname="t1_c1aaaa"] > .entry .md')!).context;
    expect(top.parentText).toBe("When the build goes green on the first try");
    expect(top.replies).toEqual(["Same, it is a myth"]);
  });
});

describe("new Reddit's lightbox", () => {
  it("offers the full file while the lightbox shows, and nothing while it is hidden", () => {
    load("post-image-funny.html");
    const full = document.querySelector(".lightboxed-content zoomable-img img") as HTMLImageElement;
    expect(candidateFor(full)).toBeUndefined();
    full.closest(".lightboxed-content")!.classList.remove("hidden");
    expect(candidateFor(full)).toMatchObject({ url: "https://i.redd.it/eksnu921pz3i1.jpeg" });
  });

  it("works when the lightbox is moved out of the post", () => {
    document.body.innerHTML = `<shreddit-media-lightbox><div class="lightboxed-content"><zoomable-img><img src="https://i.redd.it/abc123.gif" width="500" height="400"></zoomable-img></div></shreddit-media-lightbox>`;
    expect(candidateFor(document.querySelector("img")!)).toMatchObject({ url: "https://i.redd.it/abc123.gif" });
  });
});
