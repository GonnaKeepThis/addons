import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type KeepApi,
  type KeepMessage,
  keepFromMenu,
  KEEP_LINK_MENU,
  KEEP_MENU,
  KEEP_NOT_AI_MENU,
  type MenuClick,
  registerKeepMenus,
  requestAccessIfNeeded,
  resetKeepState,
} from "./keep";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PAGE = "https://blog.example.com/post";
const SRC = "https://cdn.example.com/pic.png";
const tab = { id: 7, url: PAGE };
const click: MenuClick = { menuItemId: KEEP_MENU, srcUrl: SRC, pageUrl: PAGE, frameId: 0, mediaType: "image" };

const described = {
  ok: true,
  source: { site: "web", permalink: PAGE, originalMediaUrl: SRC, community: "blog.example.com", nsfw: false },
  context: { postTitle: "A post", mediaText: "a cat", replies: [] },
};

function fakeApi(options: { inject?: boolean; pageBytes?: boolean; granted?: boolean; original?: string } = {}) {
  const sent: KeepMessage[] = [];
  const requested: string[][] = [];
  const api: KeepApi = {
    scripting: {
      async executeScript() {
        if (options.inject === false) throw new Error("cannot script this page");
        return [];
      },
    },
    tabs: {
      async sendMessage(_tabId, message) {
        sent.push(message);
        if (message.type === "gonnakeepthis/keep-describe") {
          return options.original ? { ...described, source: { ...described.source, originalMediaUrl: options.original } } : described;
        }
        if (message.type === "gonnakeepthis/keep-bytes") {
          return options.pageBytes ? { ok: true, dataUrl: `data:image/png;base64,${Buffer.from(png).toString("base64")}` } : { ok: false, error: "no" };
        }
        return true;
      },
    },
    permissions: {
      contains: async () => !!options.granted,
      request: async ({ origins }) => {
        requested.push(origins);
        return true;
      },
    },
  };
  return { api, sent, requested, toasts: () => sent.filter((m) => m.type === "gonnakeepthis/keep-toast").map((m) => m.type === "gonnakeepthis/keep-toast" && m.toast) };
}

/** fetch that serves the PNG, refuses like CORS for `blocked` hosts, and decodes data: URLs. */
const fetchFor = (blocked: string[] = []) =>
  (async (input: string | URL) => {
    const url = String(input);
    if (url.startsWith("data:")) return new Response(new Blob([png], { type: "image/png" }));
    if (blocked.some((h) => url.includes(h))) throw new TypeError("Failed to fetch");
    return new Response(new Blob([png], { type: "image/png" }));
  }) as unknown as typeof fetch;

describe("Keep this from the context menu", () => {
  beforeEach(() => resetKeepState());

  it("creates the two menu items", async () => {
    const created: Array<{ id: string; contexts: string[]; targetUrlPatterns?: string[] }> = [];
    let removed = 0;
    await registerKeepMenus({ removeAll: async () => void removed++, create: (p) => created.push(p) });
    expect(removed).toBe(1);
    expect(created.map((c) => c.id)).toEqual([KEEP_MENU, KEEP_LINK_MENU]);
    expect(created[0]!.contexts).toEqual(["image", "video"]);
    expect(created[1]!.targetUrlPatterns).toContain("*://*/*.gif?*");
  });

  it("adds the not-for-AI line only on the pages it is given, and keeps with the mark set before anything hears of the keep", async () => {
    const created: Array<{ id: string; documentUrlPatterns?: string[] }> = [];
    await registerKeepMenus({ removeAll: async () => undefined, create: (p) => created.push(p) }, ["*://*.reddit.com/*"]);
    expect(created.map((c) => c.id)).toEqual([KEEP_MENU, KEEP_NOT_AI_MENU, KEEP_LINK_MENU]);
    expect(created[1]!.documentUrlPatterns).toEqual(["*://*.reddit.com/*"]);

    const storage = new MemoryStorage();
    const { api, toasts } = fakeApi();
    const seen: Array<boolean | undefined> = [];
    const onSaved = async (id: string) => void seen.push((await storage.getCapture(id))?.user.notForAi);
    const outcome = await keepFromMenu({ ...click, menuItemId: KEEP_NOT_AI_MENU }, tab, { api, storage, fetchFn: fetchFor(), onSaved });
    expect(outcome).toMatchObject({ ok: true, status: "saved", notForAi: true });
    const [capture] = await storage.listCaptures();
    expect(capture!.user.notForAi).toBe(true);
    expect(capture!.clock?.notForAi).toBeDefined();
    await Promise.resolve();
    expect(seen).toEqual([true]);
    expect(toasts().at(-1)).toEqual({ kind: "saved", id: capture!.id, notForAi: true });
  });

  it("marks a picture already kept when it is kept again as not for AI", async () => {
    const storage = new MemoryStorage();
    const { api, toasts } = fakeApi();
    await keepFromMenu(click, tab, { api, storage, fetchFn: fetchFor() });
    expect((await storage.listCaptures())[0]!.user.notForAi).toBeUndefined();
    const again = await keepFromMenu({ ...click, menuItemId: KEEP_NOT_AI_MENU }, tab, { api, storage, fetchFn: fetchFor() });
    expect(again).toMatchObject({ ok: true, status: "duplicate", notForAi: true });
    expect((await storage.listCaptures())[0]!.user.notForAi).toBe(true);
    expect(toasts().at(-1)).toMatchObject({ kind: "duplicate", notForAi: true });
  });

  it("saves with the page's context and says so in the page", async () => {
    const storage = new MemoryStorage();
    const { api, toasts } = fakeApi();
    const saved: string[] = [];
    const outcome = await keepFromMenu(click, tab, { api, storage, fetchFn: fetchFor(), onSaved: (id) => saved.push(id) });
    expect(outcome).toMatchObject({ ok: true, status: "saved" });
    const [capture] = await storage.listCaptures();
    expect(capture!.source).toMatchObject({ site: "web", community: "blog.example.com", originalMediaUrl: SRC });
    expect(capture!.context.mediaText).toBe("a cat");
    expect(saved).toEqual([capture!.id]);
    // The sticker knows what was kept, so it can offer the way to it.
    expect(toasts()).toEqual([{ kind: "busy" }, { kind: "saved", id: capture!.id }]);

    const again = await keepFromMenu(click, tab, { api, storage, fetchFn: fetchFor() });
    expect(again).toMatchObject({ ok: true, status: "duplicate" });
  });

  it("saves the clicked file when the guessed original is gone", async () => {
    const { api } = fakeApi({ original: "https://cdn.example.com/full-gone.png" });
    const storage = new MemoryStorage();
    const fetches: string[] = [];
    const fetchFn = (async (input: string | URL) => {
      fetches.push(String(input));
      if (String(input).includes("full-gone")) return new Response("", { status: 404 });
      return new Response(new Blob([png], { type: "image/png" }));
    }) as unknown as typeof fetch;
    const outcome = await keepFromMenu(click, tab, { api, storage, fetchFn });
    expect(outcome).toMatchObject({ ok: true, status: "saved" });
    expect(fetches).toEqual(["https://cdn.example.com/full-gone.png", SRC]);
    const [saved] = await storage.listCaptures();
    expect(saved?.source.originalMediaUrl).toBe(SRC);
  });

  it("falls back to the page's own fetch when the site refuses the extension", async () => {
    const storage = new MemoryStorage();
    const { api, sent } = fakeApi({ pageBytes: true });
    const outcome = await keepFromMenu(click, tab, { api, storage, fetchFn: fetchFor(["cdn.example.com"]) });
    expect(outcome).toMatchObject({ ok: true, status: "saved" });
    expect(sent.some((m) => m.type === "gonnakeepthis/keep-bytes")).toBe(true);
  });

  it("asks for access to the media host on the next click when both ways fail", async () => {
    const storage = new MemoryStorage();
    const { api, requested, toasts } = fakeApi();
    const outcome = await keepFromMenu(click, tab, { api, storage, fetchFn: fetchFor(["cdn.example.com"]) });
    expect(outcome).toMatchObject({ ok: false, askAccess: true });
    expect(toasts().at(-1)).toMatchObject({ kind: "error", message: expect.stringMatching(/cdn\.example\.com.*again/) });
    // A different host does not prompt; the same one does, once.
    expect(requestAccessIfNeeded(api, { ...click, srcUrl: "https://other.example.com/x.png" })).toBeUndefined();
    expect(await requestAccessIfNeeded(api, click)).toBe(true);
    expect(requested).toEqual([["https://cdn.example.com/*"]]);
    expect(requestAccessIfNeeded(api, click)).toBeUndefined();
  });

  it("does not ask again for a host it already may reach", async () => {
    const { api } = fakeApi({ granted: true });
    const outcome = await keepFromMenu(click, tab, { api, storage: new MemoryStorage(), fetchFn: fetchFor(["cdn.example.com"]) });
    expect(outcome).toEqual({ ok: false, error: "the site did not let the extension download it" });
    expect(requestAccessIfNeeded(api, click)).toBeUndefined();
  });

  it("keeps a data: picture from the page and points at the page", async () => {
    const storage = new MemoryStorage();
    const { api } = fakeApi({ pageBytes: true });
    const dataSrc = "data:image/png;base64,AAAA";
    described.source.originalMediaUrl = dataSrc;
    try {
      const outcome = await keepFromMenu({ ...click, srcUrl: dataSrc }, tab, { api, storage, fetchFn: fetchFor() });
      expect(outcome).toMatchObject({ ok: true, status: "saved" });
      expect((await storage.listCaptures())[0]!.source.originalMediaUrl).toBe(PAGE);
    } finally {
      described.source.originalMediaUrl = SRC;
    }
  });

  it("still saves where no script can run, with the context the click gives", async () => {
    const storage = new MemoryStorage();
    const { api, sent } = fakeApi({ inject: false });
    const outcome = await keepFromMenu(click, tab, { api, storage, fetchFn: fetchFor() });
    expect(outcome).toMatchObject({ ok: true, status: "saved" });
    expect(sent).toEqual([]);
    expect((await storage.listCaptures())[0]!.source).toEqual({
      site: "web",
      permalink: PAGE,
      originalMediaUrl: SRC,
      community: "blog.example.com",
      nsfw: false,
    });
  });

  it("keeps the target of a picture link, and refuses streamed video", async () => {
    const storage = new MemoryStorage();
    const { api, sent } = fakeApi();
    await keepFromMenu({ menuItemId: KEEP_LINK_MENU, linkUrl: SRC, pageUrl: PAGE }, tab, { api, storage, fetchFn: fetchFor() });
    expect(sent.find((m) => m.type === "gonnakeepthis/keep-describe")).toMatchObject({ srcUrl: SRC });
    // The page could not name a file for the stream: there is nothing to keep.
    const blob = "blob:https://blog.example.com/1";
    const streamed = fakeApi({ original: blob });
    const video = await keepFromMenu({ ...click, srcUrl: blob, mediaType: "video" }, tab, { api: streamed.api, storage });
    expect(video).toMatchObject({ ok: false, error: expect.stringMatching(/streamed/) });
  });

  it("keeps a streamed Reddit video whole: the page names it, the worker finds one file", async () => {
    const storage = new MemoryStorage();
    const { api, toasts } = fakeApi({ original: "https://v.redd.it/vid9" });
    // A picture-only MP4: one track, handler 'vide'.
    const mp4 = new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70, ...new TextEncoder().encode("hdlr\0\0\0\0\0\0\0\0vide"), 1, 2, 3]);
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://v.redd.it/vid9/CMAF_720.mp4") return new Response(new Blob([mp4], { type: "video/mp4" }));
      return new Response("nope", { status: 404 });
    }) as typeof fetch;
    const got = await keepFromMenu({ ...click, srcUrl: "blob:https://www.reddit.com/2", mediaType: "video" }, tab, { api, storage, fetchFn });
    expect(got).toMatchObject({ ok: true, status: "saved", silent: true });
    const [item] = await storage.listCaptures();
    expect(item!.source.originalMediaUrl).toBe("https://v.redd.it/vid9");
    expect(item!.media.stored).toBe("file");
    expect(toasts().at(-1)).toMatchObject({ kind: "saved", silent: true });
  });
});
