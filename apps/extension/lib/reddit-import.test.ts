import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { type StorageChangeFn, updateKeys } from "./platform/exclusive";
import { describe, expect, it } from "vitest";
import { FOLLOW_EVERY_MS, REDDIT_FOLLOW_KEY, REDDIT_IMPORT_KEY, RedditImport, type RedditImportState, shownState, STALE_MS } from "./reddit-import";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function local() {
  const data: Record<string, unknown> = {};
  const writes: RedditImportState[] = [];
  return {
    data,
    writes,
    get: async (keys: string | string[] | null) => (typeof keys === "string" ? { [keys]: data[keys] } : data),
    set: async (items: Record<string, unknown>) => {
      Object.assign(data, items);
      if (items[REDDIT_IMPORT_KEY]) writes.push(items[REDDIT_IMPORT_KEY] as RedditImportState);
    },
    remove: async () => {},
    update(keys: string | readonly string[], change: StorageChangeFn): Promise<Record<string, unknown>> {
      return updateKeys(this, keys, change);
    },
  };
}

const seen = () => ({ get: async () => new Map<string, string>(), add: async () => {} });

describe("the Reddit import in the worker", () => {
  it("runs once at a time, reports while running, and ends with the result", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    let pages = 0;
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/me.json")) return json({ name: "someone" });
      if (url.includes("/saved.json")) {
        pages += 1;
        return json({ kind: "Listing", data: { after: null, children: [{ kind: "t3", data: { id: "a", title: "t", subreddit: "s", permalink: "/r/s/comments/a/t/", url: "https://i.redd.it/a.png", post_hint: "image" } }] } });
      }
      return new Response(new Blob([png.slice().buffer], { type: "image/png" }), { headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const store = local();
    const arrived: string[][] = [];
    const badges: string[] = [];
    const job = new RedditImport({ storage: () => new MemoryStorage(), local: store, seen, fetch: fetchFn, sleep: async () => {}, arrived: (ids) => arrived.push(ids), badge: (t) => badges.push(t) });
    await job.start();
    await job.start();
    await job.whenDone;
    expect(pages).toBe(1);
    const last = store.writes.at(-1)!;
    expect(last.status).toBe("done");
    if (last.status === "done") expect(last.result).toMatchObject({ user: "someone", added: 1, read: 1 });
    expect(store.writes.some((w) => w.status === "running")).toBe(true);
    expect(arrived.flat()).toHaveLength(1);
    expect(badges.at(-1)).toBe("");
  });

  it("says when Reddit has nobody signed in", async () => {
    const store = local();
    const job = new RedditImport({ storage: () => new MemoryStorage(), local: store, seen, fetch: (async () => json({}, 403)) as typeof fetch, sleep: async () => {} });
    await job.start();
    await job.whenDone;
    expect(store.writes.at(-1)).toMatchObject({ status: "failed", reason: "signed-out" });
  });

  it("shows a run nobody has written to for a minute as cut short", () => {
    const progress = { total: 10, done: 4, added: 4, duplicates: 0, skipped: 0, failed: 0, read: 4, more: true };
    const running: RedditImportState = { status: "running", user: "u", startedAt: 0, beat: 1000, progress };
    expect(shownState(running, 1000 + STALE_MS - 1)?.status).toBe("running");
    expect(shownState(running, 1000 + STALE_MS + 1)).toEqual({ status: "cut-short", progress });
  });

  it("turns on new saves after the first import, then brings in only what is new, quietly", async () => {
    const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 2, 3, 4]);
    const item = (id: string) => ({ kind: "t3", data: { id, name: `t3_${id}`, title: id, subreddit: "s", permalink: `/r/s/comments/${id}/t/`, url: `https://i.redd.it/${id}.png`, post_hint: "image" } });
    let children = [item("a"), item("b")];
    const asked: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      if (url.includes("/api/me.json")) return json({ name: "someone" });
      if (url.includes("/saved.json")) return json({ kind: "Listing", data: { after: url.includes("after=") ? null : "t3_next", children: url.includes("after=") ? [] : children } });
      const n = url.charCodeAt(url.lastIndexOf("/") + 1);
      return new Response(new Blob([png(n).slice().buffer], { type: "image/png" }), { headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    const store = local();
    const seenAll = new Map<string, string>();
    const seenFiles = () => ({
      get: async (keys: string[]) => new Map(keys.flatMap((k) => (seenAll.has(k) ? [[k, seenAll.get(k)!] as const] : []))),
      add: async (entries: Array<[string, string]>) => void entries.forEach(([k, v]) => seenAll.set(k, v)),
    });
    let clock = 1_000_000;
    const library = new MemoryStorage();
    const arrived: string[][] = [];
    const job = new RedditImport({ storage: () => library, local: store, seen: seenFiles, fetch: fetchFn, sleep: async () => {}, now: () => clock, arrived: (ids) => arrived.push(ids) });

    // Off until an import has run: no request at all.
    expect(await job.follow()).toEqual({ ok: false, why: "off" });
    expect(asked).toHaveLength(0);

    await job.start();
    await job.whenDone;
    expect(store.data[REDDIT_FOLLOW_KEY]).toMatchObject({ on: true });
    expect(await job.follow()).toEqual({ ok: false, why: "recent" });

    children = [item("c"), item("a"), item("b")];
    clock += FOLLOW_EVERY_MS + 1;
    asked.length = 0;
    arrived.length = 0;
    expect(await job.follow()).toEqual({ ok: true, added: 1 });
    // One page of 25, stopped at what was already here; only the new file downloaded.
    expect(asked.filter((u) => u.includes("/saved.json"))).toEqual(["https://www.reddit.com/user/someone/saved.json?limit=25&raw_json=1"]);
    expect(asked.filter((u) => u.includes("i.redd.it"))).toEqual(["https://i.redd.it/c.png"]);
    expect(arrived.flat()).toHaveLength(1);
    expect(store.data[REDDIT_FOLLOW_KEY]).toMatchObject({ on: true, added: 1, checkedAt: clock });
    // Quiet: the import screen's state is not touched.
    expect((store.data[REDDIT_IMPORT_KEY] as RedditImportState).status).toBe("done");

    // Turned off by the person: left off by later imports.
    store.data[REDDIT_FOLLOW_KEY] = { on: false };
    await job.start();
    await job.whenDone;
    expect(store.data[REDDIT_FOLLOW_KEY]).toMatchObject({ on: false });
  });

  it("notes when nobody is signed in to Reddit any more", async () => {
    const store = local();
    store.data[REDDIT_FOLLOW_KEY] = { on: true, checkedAt: 0 };
    const job = new RedditImport({ storage: () => new MemoryStorage(), local: store, seen, fetch: (async () => json({}, 403)) as typeof fetch, sleep: async () => {}, now: () => FOLLOW_EVERY_MS * 2 });
    expect(await job.follow()).toEqual({ ok: false, why: "signed-out" });
    expect(store.data[REDDIT_FOLLOW_KEY]).toMatchObject({ on: true, signedOut: true });
  });
});
