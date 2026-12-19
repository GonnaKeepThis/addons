import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { deleteCaptureAndFile, removedInMemory, type SeenFiles } from "@gonnakeepthis/library";
import { describe, expect, it } from "vitest";
import { bringRedditSaved, FILE_PAUSE_MS, PAGE_PAUSE_MS, redditUser } from "./reddit-saved";

const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 2, 3, 4]);
const gif = (n: number) => new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, n, 0, 1, 0]);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=UTF-8", ...headers } });
const file = (bytes: Uint8Array, type: string) => new Response(new Blob([bytes.slice().buffer], { type }), { status: 200, headers: { "content-type": type } });

const post = (id: string, data: Record<string, unknown>) => ({
  kind: "t3",
  data: { id, name: `t3_${id}`, title: `title ${id}`, subreddit: "reactiongifs", permalink: `/r/reactiongifs/comments/${id}/t/`, author: "op", ...data },
});

/** A pretend reddit.com: the routes it answers, and every request it got. */
function reddit(routes: Record<string, () => Response>) {
  const calls: Array<{ url: string; credentials?: RequestCredentials }> = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, ...(init?.credentials ? { credentials: init.credentials } : {}) });
    const route = Object.keys(routes).find((r) => url.startsWith(r));
    return route ? routes[route]!() : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const memorySeen = (): SeenFiles & { all: Map<string, string> } => {
  const all = new Map<string, string>();
  return {
    all,
    get: async (keys) => new Map(keys.flatMap((k) => (all.has(k) ? [[k, all.get(k)!] as const] : []))),
    add: async (entries) => void entries.forEach(([k, v]) => all.set(k, v)),
  };
};

describe("Reddit saved posts", () => {
  it("says so when nobody is signed in to Reddit", async () => {
    const { fetchFn } = reddit({ "https://www.reddit.com/api/me.json": () => json({}, 200) });
    expect(await redditUser(fetchFn)).toEqual({ ok: false, reason: "signed-out" });
    const forbidden = reddit({ "https://www.reddit.com/api/me.json": () => json({ error: 403 }, 403) });
    expect(await bringRedditSaved({ storage: new MemoryStorage(), fetch: forbidden.fetchFn })).toEqual({ ok: false, reason: "signed-out" });
  });

  it("reads every page with the person's sign-in, slowly, and keeps each picture with its post", async () => {
    const pages = {
      first: { kind: "Listing", data: { after: "t3_b", children: [post("a", { url: "https://i.redd.it/a.png", post_hint: "image" }), post("b", { is_self: true, selftext: "words only" })] } },
      second: {
        kind: "Listing",
        data: {
          after: null,
          children: [
            post("c", {
              is_gallery: true,
              gallery_data: { items: [{ media_id: "g1", caption: "first" }, { media_id: "g2" }] },
              media_metadata: { g1: { status: "valid", m: "image/png", s: { u: "https://preview.redd.it/g1.png" } }, g2: { status: "valid", e: "AnimatedImage", m: "image/gif", s: { gif: "https://preview.redd.it/g2.gif" } } },
            }),
            post("d", { url: "https://example.com/x", post_hint: "link" }),
          ],
        },
      },
    };
    const { fetchFn, calls } = reddit({
      "https://www.reddit.com/api/me.json": () => json({ name: "someone" }),
      "https://www.reddit.com/user/someone/saved.json?limit=100&raw_json=1&after=t3_b": () => json(pages.second),
      "https://www.reddit.com/user/someone/saved.json": () => json(pages.first),
      "https://i.redd.it/a.png": () => file(png(1), "image/png"),
      "https://i.redd.it/g1.png": () => file(png(2), "image/png"),
      "https://i.redd.it/g2.gif": () => file(gif(3), "image/gif"),
    });
    const waits: number[] = [];
    const storage = new MemoryStorage();
    const seen = memorySeen();
    const progress: number[] = [];
    const result = await bringRedditSaved({ storage, fetch: fetchFn, seen, sleep: async (ms) => void waits.push(ms), onProgress: (p) => progress.push(p.done) });

    expect(result).toMatchObject({ ok: true, user: "someone", read: 4, added: 3, duplicates: 0, failed: 0, textOnly: 1, gone: 0, elsewhere: ["https://example.com/x"], capped: false, cancelled: false });
    if (!result.ok) throw new Error("not ok");
    expect(result.total).toBe(5);
    expect(result.done).toBe(5);
    // Reddit pages with the sign-in; files without it.
    for (const c of calls) expect(c.credentials).toBe(c.url.includes("reddit.com/") ? "include" : "omit");
    expect(waits.filter((w) => w === PAGE_PAUSE_MS)).toHaveLength(1);
    expect(waits.filter((w) => w === FILE_PAUSE_MS)).toHaveLength(3);
    expect(progress.at(-1)).toBe(5);

    const captures = await storage.listCaptures();
    const gallery = captures.filter((c) => c.source.permalink.includes("/c/"));
    expect(gallery.map((c) => c.context.caption).sort()).toEqual(["first", undefined].sort());
    const a = captures.find((c) => c.source.originalMediaUrl === "https://i.redd.it/a.png")!;
    expect(a.source).toMatchObject({ site: "reddit", community: "reactiongifs", author: "op", permalink: "https://www.reddit.com/r/reactiongifs/comments/a/t/" });
    expect(a.context.postTitle).toBe("title a");
    expect(seen.all.size).toBe(3);

    // A second run reads the list again but downloads nothing it already has.
    calls.length = 0;
    const again = await bringRedditSaved({ storage, fetch: fetchFn, seen, sleep: async () => {} });
    expect(again).toMatchObject({ ok: true, added: 0, duplicates: 3 });
    expect(calls.filter((c) => c.url.includes("redd.it/"))).toHaveLength(0);
  });

  it("waits when Reddit asks it to slow down, and keeps what came in when Reddit stops answering", async () => {
    let tries = 0;
    const { fetchFn } = reddit({
      "https://www.reddit.com/api/me.json": () => json({ data: { name: "someone" } }),
      "https://www.reddit.com/user/someone/saved.json?limit=100&raw_json=1&after=t3_a": () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }),
      "https://www.reddit.com/user/someone/saved.json": () =>
        ++tries === 1 ? json({}, 429, { "retry-after": "7" }) : json({ kind: "Listing", data: { after: "t3_a", children: [post("a", { url: "https://i.redd.it/a.png", post_hint: "image" })] } }),
      "https://i.redd.it/a.png": () => file(png(1), "image/png"),
    });
    const waits: number[] = [];
    const result = await bringRedditSaved({ storage: new MemoryStorage(), fetch: fetchFn, sleep: async (ms) => void waits.push(ms) });
    expect(waits).toContain(7000);
    expect(result).toMatchObject({ ok: true, added: 1, failed: 1 });
    if (result.ok) expect(result.notes[0]).toMatch(/stopped answering after 1 items/);
  });

  it("tries the next copy when a file fails, and stops when asked", async () => {
    const { fetchFn } = reddit({
      "https://www.reddit.com/api/me.json": () => json({ name: "someone" }),
      "https://www.reddit.com/user/someone/saved.json": () =>
        json({
          kind: "Listing",
          data: { after: null, children: [post("v", { is_video: true, url: "https://v.redd.it/vv", secure_media: { reddit_video: { fallback_url: "https://v.redd.it/vv/CMAF_720.mp4" } } }), post("w", { url: "https://i.redd.it/w.png", post_hint: "image" })] },
        }),
      "https://v.redd.it/vv/CMAF_720.mp4": () => new Response("", { status: 403 }),
      "https://v.redd.it/vv/DASH_720.mp4": () => file(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]), "video/mp4"),
    });
    const controller = new AbortController();
    const result = await bringRedditSaved({
      storage: new MemoryStorage(),
      fetch: fetchFn,
      signal: controller.signal,
      sleep: async () => {},
      onProgress: (p) => {
        if (p.added === 1) controller.abort();
      },
    });
    expect(result).toMatchObject({ ok: true, added: 1, cancelled: true });
  });

  it("reads links from Reddit's data request one by one, passing over what is already here", async () => {
    const thread = (id: string) => [{ kind: "Listing", data: { children: [{ kind: "t3", data: { id, name: `t3_${id}`, title: `title ${id}`, subreddit: "x", permalink: `/r/x/comments/${id}/t/`, url: `https://i.redd.it/${id}.png`, post_hint: "image" } }] } }, { kind: "Listing", data: { children: [] } }];
    const { fetchFn, calls } = reddit({
      "https://www.reddit.com/api/me.json": () => json({ name: "someone" }),
      "https://www.reddit.com/r/x/comments/new1/t.json": () => json(thread("new1")),
      "https://www.reddit.com/r/x/comments/gone1/t.json": () => json({ message: "Not Found" }, 404),
      "https://i.redd.it/new1.png": () => file(png(9), "image/png"),
    });
    const storage = new MemoryStorage();
    const seen = memorySeen();
    // "old1" came in with an earlier run.
    const earlier = await bringRedditSaved({
      storage,
      seen,
      sleep: async () => {},
      fetch: reddit({
        "https://www.reddit.com/api/me.json": () => json({ name: "someone" }),
        "https://www.reddit.com/user/someone/saved.json": () => json({ kind: "Listing", data: { after: null, children: [{ kind: "t3", data: { id: "old1", name: "t3_old1", title: "t", subreddit: "x", permalink: "/r/x/comments/old1/t/", url: "https://i.redd.it/old1.png", post_hint: "image" } }] } }),
        "https://i.redd.it/old1.png": () => file(png(8), "image/png"),
      }).fetchFn,
    });
    expect(earlier).toMatchObject({ ok: true, added: 1 });

    const links = ["https://www.reddit.com/r/x/comments/old1/t/", "https://www.reddit.com/r/x/comments/new1/t/", "https://www.reddit.com/r/x/comments/gone1/t/", "https://www.reddit.com/r/x/comments/new1/t/"];
    const result = await bringRedditSaved({ storage, seen, fetch: fetchFn, sleep: async () => {}, links });
    expect(result).toMatchObject({ ok: true, read: 3, added: 1, duplicates: 1, gone: 1, failed: 0, total: 3, done: 3, capped: false });
    expect(calls.some((c) => c.url.includes("old1"))).toBe(false);
  });

  it("never brings back by itself what the person unkept, from the list or the data request", async () => {
    const page = { kind: "Listing", data: { after: null, children: [post("a", { url: "https://i.redd.it/a.png", post_hint: "image" }), post("b", { url: "https://i.redd.it/b.png", post_hint: "image" })] } };
    const routes = {
      "https://www.reddit.com/api/me.json": () => json({ name: "someone" }),
      "https://www.reddit.com/user/someone/saved.json": () => json(page),
      "https://www.reddit.com/r/reactiongifs/comments/a/t.json": () => json([page, { kind: "Listing", data: { children: [] } }]),
      "https://i.redd.it/a.png": () => file(png(1), "image/png"),
      "https://i.redd.it/b.png": () => file(png(2), "image/png"),
    };
    const storage = new MemoryStorage();
    const seen = memorySeen();
    const removed = removedInMemory();
    const first = await bringRedditSaved({ storage, seen, removed, fetch: reddit(routes).fetchFn, sleep: async () => {} });
    expect(first).toMatchObject({ ok: true, added: 2 });
    const a = (await storage.listCaptures()).find((c) => c.source.originalMediaUrl.endsWith("a.png"))!;
    await deleteCaptureAndFile(storage, a.id, removed);

    // The check for new saves, a whole run, and the data request's link: none of them fetch or keep it.
    for (const extra of [{ untilKnown: true, pageSize: 25 }, {}, { links: ["https://www.reddit.com/r/reactiongifs/comments/a/t/"] }]) {
      const { fetchFn, calls } = reddit(routes);
      const again = await bringRedditSaved({ storage, seen, removed, fetch: fetchFn, sleep: async () => {}, ...extra });
      expect(again).toMatchObject({ ok: true, added: 0, removed: 1 });
      expect(calls.some((c) => c.url === "https://i.redd.it/a.png")).toBe(false);
      expect(await storage.capturesWithHash!(a.contentHash)).toHaveLength(0);
    }

    // Another device's record of it, or a fresh start of the seen list: the picture itself is known as unkept.
    const fresh = await bringRedditSaved({ storage, seen: memorySeen(), removed, fetch: reddit(routes).fetchFn, sleep: async () => {} });
    expect(fresh).toMatchObject({ ok: true, added: 0, duplicates: 1, removed: 1 });
    expect(await storage.capturesWithHash!(a.contentHash)).toHaveLength(0);

    // Asked for by hand: back it comes.
    const back = await bringRedditSaved({ storage, seen, removed, again: true, fetch: reddit(routes).fetchFn, sleep: async () => {} });
    expect(back).toMatchObject({ ok: true, added: 1, removed: 0 });
  });
});
