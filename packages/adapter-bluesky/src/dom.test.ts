// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { embeddedMedia, readThread, threadUrl, type ThreadResponse } from "./api";
import { candidateFor, contextFromDom, findMedia, locate, originalFromDom, parsePostUrl, postUrl } from "./dom";
import { blueskyAdapter } from "./index";
import { resolveCandidate } from "./resolve";

// Scrubbed outerHTML and API responses of real pages: see fixtures/recorded/README.md.
const dir = join(import.meta.dirname, "../fixtures/recorded");
const load = (name: string) => {
  document.body.innerHTML = readFileSync(join(dir, name), "utf8");
};
const json = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8")) as ThreadResponse;

const PAGE = "https://bsky.app/profile/bsky.app/post/3mxu3hsnebc2v";
const ROOT_CID = "bafkreidvywlo2nyrizqs7vy7rl7e4m5hedt75lxq2xcpb4rlljvtyqhck4";
const GIF = "https://k.gifs.bsky.app/ii/c3a19a0b747a76e98651f2b9a3cca5ff/88/0d/5kCbk38A.gif";

const byAuthor = (handle: string) => findMedia(document).filter((m) => m.element.closest(`[data-testid$="-by-${handle}"]`));

describe("post URLs", () => {
  it("parses post URLs and nothing else", () => {
    expect(parsePostUrl("/profile/bsky.app/post/3mxu3hsnebc2v")).toEqual({ actor: "bsky.app", rkey: "3mxu3hsnebc2v" });
    expect(parsePostUrl("/profile/bsky.app/post/3mxu3hsnebc2v/liked-by")).toBeUndefined();
    expect(parsePostUrl("https://example.com/profile/a/post/b")).toBeUndefined();
    expect(parsePostUrl("/profile/bsky.app")).toBeUndefined();
  });

  it("asks the public API for the post with its parents and direct replies", () => {
    const u = new URL(threadUrl("bsky.app", "3mxu3hsnebc2v"));
    expect(u.hostname).toBe("public.api.bsky.app");
    expect(u.searchParams.get("uri")).toBe("at://bsky.app/app.bsky.feed.post/3mxu3hsnebc2v");
  });
});

describe("thread page", () => {
  it("finds images and picker GIFs, and skips avatars", () => {
    load("thread.html");
    const media = findMedia(document);
    expect(media.length).toBeGreaterThan(1);
    for (const m of media) expect(m.url).toMatch(/^https:\/\/(cdn\.bsky\.app\/img\/feed_|k\.gifs\.bsky\.app\/ii\/)/);
    expect(media.some((m) => m.element.tagName === "VIDEO")).toBe(true);
  });

  it("locates the focused post from the page URL, and replies from their own links", () => {
    load("thread.html");
    const [root] = byAuthor("bsky.app");
    expect(postUrl(locate(root!.element, PAGE)!)).toBe(PAGE);
    const [gif] = byAuthor("user6.bsky.social");
    expect(postUrl(locate(gif!.element, PAGE)!)).toBe("https://bsky.app/profile/user6.bsky.social/post/3mxu44d3qek2q");
  });

  it("saves the full-size JPEG of an image, with the post text and alt text", () => {
    load("thread.html");
    const [root] = byAuthor("bsky.app");
    expect(originalFromDom(root!)).toBe(`https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:z72i7hdynmk6r22z27h6tvur/${ROOT_CID}@jpeg`);
    const { context, author } = contextFromDom(root!.element);
    expect(author).toBe("bsky.app");
    expect(context.caption).toBe("saw some cool clouds today");
    expect(context.mediaText).toMatch(/cloud inversion/);
  });

  it("falls back to the GIF's WebM when the API is out of reach", async () => {
    load("thread.html");
    const [gif] = byAuthor("user6.bsky.social");
    const offline = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    const r = await resolveCandidate(gif!, { fetch: offline, pageUrl: PAGE });
    expect(r.source.originalMediaUrl).toMatch(/^https:\/\/k\.gifs\.bsky\.app\/ii\/c3a19a0b747a76e98651f2b9a3cca5ff\/.*\.webm$/);
    expect(r.source.site).toBe("bluesky");
    expect(r.context.mediaText).toMatch(/Gyllenhaal/);
  });
});

describe("feed page", () => {
  it("finds media in feed items and locates each by its own link", () => {
    load("feed.html");
    const media = findMedia(document);
    expect(media.length).toBeGreaterThan(0);
    for (const m of media) expect(locate(m.element, "https://bsky.app/")).toBeDefined();
  });
});

describe("thread API", () => {
  it("reads the root post: its text, likes and most liked replies", () => {
    const r = readThread(json("thread-root.json"))!;
    expect(r.context.postTitle).toBe("saw some cool clouds today");
    expect(r.context.caption).toBe("saw some cool clouds today");
    expect(r.context.parentText).toBeUndefined();
    expect(r.context.score).toBe(7679);
    expect(r.context.replies[0]).toMatch(/Manchester/);
    expect(r.context.replies.length).toBeLessThanOrEqual(5);
    expect(r.media).toEqual([expect.objectContaining({ key: ROOT_CID, url: expect.stringMatching(/feed_fullsize.*@jpeg$/) })]);
    expect(r.nsfw).toBe(false);
  });

  it("reads a GIF reply: the real GIF, its title, and what it answered", () => {
    const r = readThread(json("thread-reply-gif.json"))!;
    expect(r.media).toEqual([{ url: GIF, key: "c3a19a0b747a76e98651f2b9a3cca5ff", label: "Jake Gyllenhaal Laughs and Points: That's You" }]);
    expect(r.context.parentText).toBe("saw some cool clouds today");
    expect(r.context.postTitle).toBe("saw some cool clouds today");
    expect(r.context.caption).toBeUndefined();
  });

  it("marks adult labels and reads media inside a quote", () => {
    const response = json("thread-root.json");
    response.thread.post!.labels = [{ val: "porn" }];
    expect(readThread(response)!.nsfw).toBe(true);
    const inner = response.thread.post!.embed!;
    expect(embeddedMedia({ $type: "app.bsky.embed.recordWithMedia#view", media: inner })).toHaveLength(1);
    expect(embeddedMedia({ external: { uri: "https://example.com/a.gif" } })).toEqual([]);
  });

  it("resolves a GIF reply on the page to the GIF file, without cookies", async () => {
    load("thread.html");
    const [gif] = byAuthor("user6.bsky.social");
    const calls: Array<[string, RequestInit | undefined]> = [];
    const api = (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return Response.json(json("thread-reply-gif.json"));
    }) as unknown as typeof fetch;
    const r = await resolveCandidate(gif!, { fetch: api, pageUrl: PAGE });
    expect(r.source).toEqual({
      site: "bluesky",
      permalink: "https://bsky.app/profile/user6.bsky.social/post/3mxu44d3qek2q",
      originalMediaUrl: GIF,
      nsfw: false,
      author: "user6.bsky.social",
    });
    expect(r.context.parentText).toBe("saw some cool clouds today");
    expect(calls[0]![1]?.credentials).toBe("omit");
  });
});

describe("blueskyAdapter", () => {
  it("identifies itself and only claims bsky.app", () => {
    expect(blueskyAdapter.site).toBe("bluesky");
    expect(blueskyAdapter.matches).toEqual(["*://bsky.app/*"]);
  });
});

describe("bluesky GIF under its pause button", () => {
  it("maps the button laid over a GIF to the GIF", () => {
    document.body.innerHTML = `<div data-testid="postThreadItem-by-a.bsky.social"><div><video aria-label="Snow Day"><source src="https://k.gifs.bsky.app/ii/abc/a3/93/x.webm" type="video/webm"></video><button aria-label="Pause GIF"></button></div></div>`;
    expect(candidateFor(document.querySelector("button")!)?.url).toBe("https://k.gifs.bsky.app/ii/abc/a3/93/x.webm");
  });
});
