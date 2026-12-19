import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { seedLibrary } from "@gonnakeepthis/library";
import { describe, expect, it, vi } from "vitest";
import { MAX_PREVIEW_BYTES, PickerBackend, type PickerImages } from "./backend";
import type { PickerFileResponse, PickerSearchResponse } from "./messages";

const NOW = new Date("2026-11-27T10:00:00.000Z");
const render = async (_: unknown, i: number) =>
  new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i, i + 1, i + 2])], { type: "image/png" });

async function setup() {
  const storage = new MemoryStorage();
  const captures = await seedLibrary(storage, render, undefined, NOW.getTime());
  const images: PickerImages = {
    thumbnail: vi.fn(async (c, _load) => `data:image/webp;base64,${c.contentHash.slice(0, 4)}`),
    toPng: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
  };
  return { storage, captures, images, backend: new PickerBackend(storage, images, () => NOW) };
}

const search = (backend: PickerBackend, text: string, have: string[] = [], session = "s1") =>
  backend.handle({ type: "gonnakeepthis/picker-search", text, limit: 40, have, session }) as Promise<PickerSearchResponse>;

describe("PickerBackend", () => {
  it("lists the library by uses and recency, with thumbnails only where missing", async () => {
    const { backend, images } = await setup();
    const first = await search(backend, "");
    if (!first.ok) throw new Error(first.error);
    expect(first.total).toBe(10);
    // A favourite used today edges out one used more often but less recently.
    expect(first.items.slice(0, 2).map((i) => i.title)).toEqual(["My cat thinks she runs the house", "Deploying on a Friday"]);
    expect(first.items.every((i) => i.thumb?.startsWith("data:"))).toBe(true);
    const again = await search(backend, "", first.items.map((i) => i.contentHash));
    expect(again.ok && again.items.some((i) => "thumb" in i)).toBe(false);
    // Cached: no second decode.
    expect(images.thumbnail).toHaveBeenCalledTimes(10);
  });

  it("browses for the popup: sections, pages, filters and tag chips", async () => {
    const { backend } = await setup();
    const browse = (b: object, limit = 40) =>
      backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit, have: [], session: "b", browse: { sort: "top", ...b } }) as Promise<PickerSearchResponse>;
    const top = await browse({ wantTags: true });
    if (!top.ok) throw new Error(top.error);
    expect(top.all).toBe(10);
    expect(top.sections?.[0]?.id).toBe("recent");
    expect(top.sections?.reduce((n, s) => n + s.count, 0)).toBe(10);
    expect(new Set(top.items.map((i) => i.id)).size).toBe(10);
    expect(top.tags?.length).toBeGreaterThan(0);
    // Pages: the second one has no headings.
    const page2 = await browse({ offset: 4 }, 4);
    expect(page2.ok && page2.items.map((i) => i.id)).toEqual(top.items.slice(4, 8).map((i) => i.id));
    expect(page2.ok && page2.sections).toBeUndefined();
    // Filters narrow the list; a plain order has no headings.
    const tag = top.tags![0]![0];
    const tagged = await browse({ tag, sort: "newest" });
    expect(tagged.ok && tagged.items.every((i) => i.tags.includes(tag))).toBe(true);
    expect(tagged.ok && tagged.sections).toBeUndefined();
    const moving = await browse({ moving: true });
    expect(moving.ok && moving.items.every((i) => i.animated)).toBe(true);
  });

  it("pages the reply picker on every path, with sections on the first page only", async () => {
    const { backend } = await setup();
    const ask = (extra: object) => backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 4, have: [], session: "p", ...extra }) as Promise<PickerSearchResponse>;
    const all = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 40, have: [], session: "p" })) as PickerSearchResponse;
    if (!all.ok) throw new Error(all.error);
    const pages = [await ask({}), await ask({ offset: 4 }), await ask({ offset: 8 })];
    expect(pages.flatMap((p) => (p.ok ? p.items.map((i) => i.id) : []))).toEqual(all.items.map((i) => i.id));
    expect(pages.every((p) => p.ok && p.total === 10)).toBe(true);
    expect(pages[1]!.ok && pages[1]!.sections).toBeUndefined();
    // Typed words page too.
    const typed = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "a", limit: 40, have: [], session: "p" })) as PickerSearchResponse;
    if (!typed.ok) throw new Error(typed.error);
    const second = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "a", limit: 2, have: [], session: "p", offset: 2 })) as PickerSearchResponse;
    expect(second.ok && second.items.map((i) => i.id)).toEqual(typed.items.slice(2, 4).map((i) => i.id));
  });

  it("orders the reply picker as chosen, and remembers the choice for the next picker", async () => {
    const { backend } = await setup();
    const ask = (extra: object) => backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 40, have: [], session: "o", ...extra }) as Promise<PickerSearchResponse>;
    const top = await ask({});
    expect(top.ok && top.order).toBe("top");
    const newest = await ask({ order: "newest" });
    if (!newest.ok) throw new Error(newest.error);
    expect(newest.order).toBe("newest");
    expect(newest.sections).toBeUndefined();
    const added = newest.items.map((i) => i.id);
    // Asked again without an order: the remembered one.
    const again = await ask({});
    expect(again.ok && again.order).toBe("newest");
    expect(again.ok && again.items.map((i) => i.id)).toEqual(added);
    const back = await ask({ order: "top" });
    expect(back.ok && back.sections?.length).toBeGreaterThan(0);
  });

  it("puts what was kept from the page it is open on first", async () => {
    const { backend, captures } = await setup();
    const target = captures[5]!;
    const page = `${target.source.permalink.replace(/\/$/, "")}/someComment/?utm_source=share`;
    const r = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 40, have: [], session: "h", page })) as PickerSearchResponse;
    if (!r.ok) throw new Error(r.error);
    expect(r.items[0]!.id).toBe(target.id);
    expect(r.sections?.[0]).toEqual({ id: "here", count: 1 });
    expect(new Set(r.items.map((i) => i.id)).size).toBe(10);
    // Typed words: no "here" row.
    const typed = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "cat", limit: 40, have: [], session: "h", page })) as PickerSearchResponse;
    expect(typed.ok && typed.sections).toBeUndefined();
  });

  it("searches tags as you type", async () => {
    const { backend } = await setup();
    const r = await search(backend, "sarc");
    expect(r.ok && r.items.map((i) => i.title)).toEqual(["My cat thinks she runs the house", "What's the dumbest thing you've done at work?"]);
    expect(r.ok && r.close).toBeFalsy();
  });

  it("says when what it found only comes close, in the reply box and in the popup", async () => {
    const { backend } = await setup();
    // No item holds both words, so only the close matches (any of the words) find something.
    const typed = await search(backend, "sarcasm qqqq");
    expect(typed.ok && typed.items.length).toBeGreaterThan(0);
    expect(typed.ok && typed.close).toBe(true);
    const browsed = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "sarcasm qqqq", limit: 40, have: [], session: "c", browse: { sort: "top" } })) as PickerSearchResponse;
    expect(browsed.ok && browsed.close).toBe(true);
  });

  it("counts a use and ranks by it on the next search", async () => {
    const { storage, captures, images } = await setup();
    const backend = new PickerBackend(storage, images, () => new Date(NOW.getTime() + 60_000));
    const hmm = captures.find((c) => c.context.postTitle?.startsWith("ELI5"))!;
    for (let i = 0; i < 20; i++) await backend.handle({ type: "gonnakeepthis/picker-used", id: hmm.id });
    expect((await storage.getCapture(hmm.id))?.usage.count).toBe(20);
    const r = await search(backend, "");
    expect(r.ok && r.items[0]?.id).toBe(hmm.id);
  });

  it("reads the library once and follows announced changes", async () => {
    const { backend, storage, captures } = await setup();
    const reads = vi.spyOn(storage, "listCaptures");
    await search(backend, "", [], "a");
    await search(backend, "", [], "b");
    expect(reads).toHaveBeenCalledTimes(1);
    await storage.deleteCapture(captures[1]!.id);
    backend.libraryChanged({ kind: "delete", ids: [captures[1]!.id] });
    expect(await search(backend, "", [], "b")).toMatchObject({ total: 9 });
    const target = captures[2]!;
    await storage.putCapture({ ...target, user: { ...target.user, tags: [...target.user.tags, "zebrafish"] } });
    backend.libraryChanged({ kind: "upsert", ids: [target.id] });
    const found = await search(backend, "zebrafish", [], "c");
    expect(found.ok && found.items.map((i) => i.id)).toEqual([target.id]);
    backend.libraryChanged({ kind: "reset" });
    await search(backend, "", [], "d");
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("reads everything again when a new session finds the stored count moved without a word", async () => {
    const { storage, captures, images } = await setup();
    const counted = Object.assign(storage, { count: async () => (await storage.listCaptures()).length });
    const backend = new PickerBackend(counted, images, () => NOW);
    await search(backend, "", [], "a");
    await storage.deleteCapture(captures[1]!.id);
    // The same session keeps what it showed; the next one notices.
    expect(await search(backend, "", [], "a")).toMatchObject({ total: 10 });
    expect(await search(backend, "", [], "b")).toMatchObject({ total: 9 });
  });

  it("serves a PNG for the clipboard and the original for downloads", async () => {
    const { backend, captures, images } = await setup();
    const id = captures[0]!.id;
    const png = (await backend.handle({ type: "gonnakeepthis/picker-file", id, as: "png" })) as PickerFileResponse;
    // Already a PNG: passed through without re-encoding.
    expect(png).toMatchObject({ ok: true, mimeType: "image/png" });
    expect(images.toPng).not.toHaveBeenCalled();
    const original = (await backend.handle({ type: "gonnakeepthis/picker-file", id, as: "original" })) as PickerFileResponse;
    expect(original.ok && original.name).toMatch(/^image-[0-9a-f]{8}\.png$/);
    expect(await backend.handle({ type: "gonnakeepthis/picker-file", id: "nope", as: "png" })).toMatchObject({ ok: false });
  });

  it("previews without keeping a link-only file, and skips files too big to send", async () => {
    const { storage, captures, images } = await setup();
    const c = captures[0]!;
    const file = (await storage.getFile(c.contentHash))!;
    await storage.putCapture({ ...c, media: { ...c.media, stored: "link" } });
    await storage.deleteFile(c.contentHash);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(file, { status: 200 })));
    try {
      const backend = new PickerBackend(storage, images, () => NOW, async () => true);
      const preview = (await backend.handle({ type: "gonnakeepthis/picker-file", id: c.id, as: "preview" })) as PickerFileResponse;
      expect(preview).toMatchObject({ ok: true, mimeType: c.media.mimeType });
      expect(await storage.getFile(c.contentHash)).toBeUndefined();
      await backend.handle({ type: "gonnakeepthis/picker-file", id: c.id, as: "original" });
      expect(await storage.getFile(c.contentHash)).toBeDefined();

      const big = captures[1]!;
      await storage.putFile(big.contentHash, new Blob([new Uint8Array(MAX_PREVIEW_BYTES + 1)], { type: big.media.mimeType }));
      expect(await backend.handle({ type: "gonnakeepthis/picker-file", id: big.id, as: "preview" })).toMatchObject({ ok: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe("suggestions for the reply", () => {
    const suggestSearch = (backend: PickerBackend, replyTo: string, session = "s1", text = "") =>
      backend.handle({ type: "gonnakeepthis/picker-search", text, limit: 40, have: [], session, replyTo }) as Promise<PickerSearchResponse>;

    it("orders by what fits the comment, learns from picks and reports both ranks", async () => {
      const { storage, captures, images } = await setup();
      const picked: Array<[number, number]> = [];
      const backend = new PickerBackend(storage, images, () => NOW, undefined, {
        enabled: async () => true,
        picked: async (s, p) => void picked.push([s, p]),
      });
      const target = captures.find((c) => c.context.postTitle?.startsWith("ELI5"))!;
      // Plain order puts it low: never used.
      const plain = await search(backend, "");
      expect(plain.ok && plain.items.findIndex((i) => i.id === target.id)).toBeGreaterThan(3);

      await backend.handle({ type: "gonnakeepthis/picker-used", id: target.id, site: "reddit", replyTo: "the landlord kept my whole deposit" });
      expect(picked).toHaveLength(1);
      expect(picked[0]![1]).toBeGreaterThan(3);

      const next = await suggestSearch(backend, "my landlord wants a deposit again", "s2");
      if (!next.ok) throw new Error(next.error);
      expect(next.suggested).toBe(true);
      expect(next.items[0]!.id).toBe(target.id);
      expect(next.items[0]!.why).toMatch(/landlord|deposit/);

      // Typed text is a plain search, as before.
      const typed = await suggestSearch(backend, "my landlord wants a deposit again", "s2", "cat");
      expect(typed.ok && typed.suggested).toBeFalsy();
    });

    it("keeps the plain order when off, or when nothing in the comment is usable", async () => {
      const { storage, images } = await setup();
      const off = new PickerBackend(storage, images, () => NOW, undefined, { enabled: async () => false, picked: async () => {} });
      const r1 = await suggestSearch(off, "prod is down");
      expect(r1.ok && !r1.suggested).toBe(true);
      const on = new PickerBackend(storage, images, () => NOW);
      const r2 = await suggestSearch(on, "zzzz qqqq");
      expect(r2.ok && !r2.suggested).toBe(true);
    });
  });

  describe("usage diary", () => {
    it("records a pick with derived values only, and the words only when allowed", async () => {
      const { storage, captures, images } = await setup();
      const entries: unknown[] = [];
      let keepWords = false;
      const backend = new PickerBackend(storage, images, () => NOW, undefined, undefined, {
        record: async (e) => void entries.push(e),
        keepWords: async () => keepWords,
      });
      const target = captures.find((c) => c.user.tags.length > 0)!;
      const word = target.user.tags[0]!;
      await search(backend, word);
      const reply = "the landlord kept my whole deposit";
      await backend.handle({ type: "gonnakeepthis/picker-used", id: target.id, site: "reddit", replyTo: reply, action: "inserted", text: word, shownRank: 2, host: "reddit.com" });
      expect(entries).toHaveLength(1);
      const e = entries[0] as Record<string, unknown>;
      expect(e).toMatchObject({ kind: "pick", from: "picker", action: "inserted", typed: true, words: 1, shownRank: 2, host: "reddit.com" });
      expect(e.matched).toContain("user-tag");
      expect(e).not.toHaveProperty("text");
      expect(JSON.stringify(e)).not.toContain("landlord");
      expect(JSON.stringify(e)).not.toContain(target.id);
      keepWords = true;
      await backend.handle({ type: "gonnakeepthis/picker-used", id: target.id, action: "copied", text: word });
      expect(entries[1]).toMatchObject({ text: word, item: { uses: target.usage.count + 1 } });
    });

    it("tells popup and sidebar picks from the in-page picker, and writes hosts without www", async () => {
      const { storage, captures, images } = await setup();
      const entries: Array<Record<string, unknown>> = [];
      const backend = new PickerBackend(storage, images, () => NOW, undefined, undefined, {
        record: async (e) => void entries.push(e as never),
        keepWords: async () => false,
      });
      const id = captures[0]!.id;
      await backend.handle({ type: "gonnakeepthis/picker-used", id, action: "link", surface: "popup", host: "www.reddit.com" });
      await backend.handle({ type: "gonnakeepthis/picker-used", id, action: "dragged", surface: "sidebar" });
      await backend.handle({ type: "gonnakeepthis/picker-used", id, action: "inserted", host: "old.reddit.com" });
      expect(entries.map((e) => [e.from, e.host])).toEqual([
        ["popup", "reddit.com"],
        ["sidebar", undefined],
        ["picker", "old.reddit.com"],
      ]);
    });
  });
});

describe("PickerBackend with shelves", () => {
  async function withShelf() {
    const { storage, captures, images } = await setup();
    const onShelf = new Set(captures.slice(0, 3).map((c) => c.id));
    const hashes = captures.slice(0, 3).map((c) => c.contentHash);
    const remembered = new Map<string, string>();
    const start: { shelf?: string } = {};
    const scopes = {
      start: async () => start.shelf,
      shelves: async () => [{ id: "crew", name: "Crew" }],
      captures: async (scope: string) => ({
        captures: scope === "crew" ? captures.filter((c) => onShelf.has(c.id)) : captures,
        shelvesOf: new Map(hashes.map((h) => [h, ["Crew"]])),
      }),
      remembered: async (host: string) => remembered.get(host),
      remember: async (host: string, scope: string) => void remembered.set(host, scope),
    };
    const backend = new PickerBackend(storage, images, () => NOW, undefined, undefined, undefined, scopes);
    return { backend, remembered, onShelf, start };
  }
  const ask = (backend: PickerBackend, extra: { scope?: string; host?: string; session?: string } = {}) =>
    backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 40, have: [], session: extra.session ?? "s1", ...extra }) as Promise<PickerSearchResponse>;

  it("offers scope chips, marks shelf items, and remembers the scope per site", async () => {
    const { backend, remembered } = await withShelf();
    const all = await ask(backend, { host: "discord.com" });
    if (!all.ok) throw new Error(all.error);
    expect(all.scopes?.map((s) => s.id)).toEqual(["all", "mine", "crew"]);
    expect(all.scope).toBe("all");
    expect(all.total).toBe(10);
    expect(all.items.filter((i) => i.shelves?.includes("Crew"))).toHaveLength(3);

    const crew = await ask(backend, { host: "discord.com", scope: "crew" });
    expect(crew.ok && crew.total).toBe(3);
    expect(remembered.get("discord.com")).toBe("crew");
    // Next time the picker opens on that site, it starts in the shelf.
    const again = await ask(backend, { host: "discord.com", session: "s2" });
    expect(again.ok && again.scope).toBe("crew");
    expect(again.ok && again.total).toBe(3);
    // A scope that no longer exists falls back to everything.
    const gone = await ask(backend, { host: "x.com", scope: "left-shelf" });
    expect(gone.ok && gone.scope).toBe("all");
  });

  it("starts in the chosen shelf everywhere, except where a site remembers another scope", async () => {
    const { backend, remembered, start } = await withShelf();
    start.shelf = "crew";
    const fresh = await ask(backend, { host: "web.whatsapp.com" });
    expect(fresh.ok && fresh.scope).toBe("crew");
    expect(fresh.ok && fresh.total).toBe(3);
    remembered.set("discord.com", "all");
    const site = await ask(backend, { host: "discord.com", session: "s2" });
    expect(site.ok && site.scope).toBe("all");
    // A start shelf that was left falls back to everything.
    start.shelf = "left-shelf";
    const gone = await ask(backend, { host: "x.com", session: "s3" });
    expect(gone.ok && gone.scope).toBe("all");
  });

  it("shows no chips without shelves", async () => {
    const { backend } = await setup();
    const r = await ask(backend);
    expect(r.ok && r.scopes).toBeUndefined();
  });
});

describe("the start shelf and per-site choices (scopeMemory)", () => {
  it("remembers “All” on a site only once a start shelf exists, and no site is called “*”", async () => {
    const { setPlatform, platform } = await import("../platform");
    const { memoryPlatform } = await import("../platform/memory");
    const { scopeMemory, setStartScope, sitesWithOwnScope, forgetSiteScopes, SCOPE_KEY } = await import("./scopes");
    setPlatform(memoryPlatform());
    try {
      const scopes = scopeMemory();
      await scopes.remember("discord.com", "all");
      expect((await platform().storage.get(SCOPE_KEY))[SCOPE_KEY]).toEqual({});
      await setStartScope("crew");
      await scopes.remember("discord.com", "all");
      await scopes.remember("*", "mine");
      expect(await scopes.remembered("*")).toBeUndefined();
      expect(await scopes.start()).toBe("crew");
      expect(await scopes.remembered("discord.com")).toBe("all");
      expect(await sitesWithOwnScope("crew")).toBe(1);
      await forgetSiteScopes();
      expect((await platform().storage.get(SCOPE_KEY))[SCOPE_KEY]).toEqual({ "*": "crew" });
    } finally {
      setPlatform(undefined);
    }
  });
});

