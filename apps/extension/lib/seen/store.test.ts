import { describe, expect, it } from "vitest";
import type { Sighting } from "./pool";
import { parseSeen, readPool, SEEN_KEY, SEEN_MESSAGE, SEEN_OUTCOMES_KEY, SEEN_POOL_KEY, SeenRequestSchema, SeenStore } from "./store";

const memory = (start: Record<string, unknown> = {}) => {
  const data: Record<string, unknown> = { ...start };
  return {
    data,
    get: async (key: string | string[]) => Object.fromEntries((Array.isArray(key) ? key : [key]).filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (items: Record<string, unknown>) => void Object.assign(data, structuredClone(items)),
    remove: async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
  };
};

const sighting = (n: number, over: Partial<Sighting> = {}): Sighting => ({
  key: `https://preview.redd.it/slug-v0-p${n}.gif?width=320&s=abc`,
  source: { site: "reddit", permalink: `https://www.reddit.com/r/test/comments/abc/t/c${n}/`, originalMediaUrl: `https://i.redd.it/p${n}.gif`, nsfw: false },
  context: { replies: [] },
  kind: "gif",
  thread: "reddit:abc",
  onScreenMs: 2000,
  plays: 0,
  opened: 0,
  ...over,
});
const observe = (...sightings: Sighting[]) => ({ type: SEEN_MESSAGE, op: "observe" as const, sightings, threads: [] });

describe("SeenStore", () => {
  it("records nothing while the switch is off", async () => {
    const local = memory();
    const store = new SeenStore({ local, kept: async () => false });
    expect(await store.handle(observe(sighting(1)))).toEqual({ ok: true, count: 0 });
    expect(SEEN_POOL_KEY in local.data).toBe(false);
    expect(parseSeen(undefined).on).toBe(false);
  });

  it("pools by the picture, whatever size the page showed, and leaves out what is kept", async () => {
    const local = memory({ [SEEN_KEY]: { on: true } });
    const store = new SeenStore({ local, kept: async (urls) => urls.includes("https://i.redd.it/p2.gif") });
    await store.handle(observe(sighting(1), sighting(2)));
    await store.handle(observe(sighting(1, { key: "https://preview.redd.it/slug-v0-p1.gif?width=640&s=def", plays: 1 })));
    const pool = await readPool(local);
    expect(pool.items.map((i) => i.key)).toEqual(["i.redd.it/p1.gif"]);
    expect(pool.items[0]!.signals).toMatchObject({ plays: 1, onScreenMs: 4000 });
  });

  it("writes one at a time, so two tabs cannot undo each other", async () => {
    const local = memory({ [SEEN_KEY]: { on: true } });
    const store = new SeenStore({ local, kept: async () => false });
    await Promise.all([1, 2, 3, 4, 5].map((n) => store.handle(observe(sighting(n)))));
    expect((await readPool(local)).items).toHaveLength(5);
  });

  it("notes what became of each: kept on a page, kept from the pool, not for me", async () => {
    const local = memory({ [SEEN_KEY]: { on: true } });
    const store = new SeenStore({ local, kept: async () => false, now: () => 1000 });
    await store.handle(observe(sighting(1), sighting(2), sighting(3), sighting(4)));
    await store.keptOnPage(["https://preview.redd.it/x-v0-p1.gif?width=100", undefined]);
    await store.handle({ type: SEEN_MESSAGE, op: "kept", key: "i.redd.it/p2.gif" });
    await store.handle({ type: SEEN_MESSAGE, op: "dismiss", key: "i.redd.it/p3.gif" });
    await store.handle({ type: SEEN_MESSAGE, op: "passed", keys: ["i.redd.it/p4.gif", "nothing"] });
    const pool = await readPool(local);
    expect(pool.items.map((i) => [i.key, i.signals.passes])).toEqual([["i.redd.it/p4.gif", 1]]);
    expect((local.data[SEEN_OUTCOMES_KEY] as Array<{ outcome: string }>).map((o) => o.outcome)).toEqual(["kept-page", "kept-pool", "not-for-me"]);
  });

  it("puts back what Not for me took, and clears everything on request", async () => {
    const local = memory({ [SEEN_KEY]: { on: true } });
    const store = new SeenStore({ local, kept: async () => false });
    await store.handle(observe(sighting(1)));
    const [item] = (await readPool(local)).items;
    await store.handle({ type: SEEN_MESSAGE, op: "dismiss", key: item!.key });
    expect((await store.handle({ type: SEEN_MESSAGE, op: "restore", item })).ok && (await readPool(local)).items).toHaveLength(1);
    await store.handle({ type: SEEN_MESSAGE, op: "clear" });
    expect(SEEN_POOL_KEY in local.data || SEEN_OUTCOMES_KEY in local.data).toBe(false);
    // The switch is the person's; clearing does not flip it.
    expect(parseSeen(local.data[SEEN_KEY]).on).toBe(true);
  });

  it("refuses a report that is not shaped like one", () => {
    expect(SeenRequestSchema.safeParse({ type: SEEN_MESSAGE, op: "observe", sightings: [{ key: "x" }], threads: [] }).success).toBe(false);
    expect(SeenRequestSchema.safeParse({ type: SEEN_MESSAGE, op: "erase-library" }).success).toBe(false);
  });
});
