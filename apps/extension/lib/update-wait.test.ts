import { beforeEach, describe, expect, it } from "vitest";
import { holdUpdate, newer, resetHolds, RETRY_RELOAD_MS, UPDATE_ALARM, UPDATE_ASK_MESSAGE, UPDATE_RELEASED_MESSAGE, type UpdatePending, UpdateWaiter } from "./update-wait";

function setup(version = "0.4.0") {
  let pending: UpdatePending | undefined;
  const alarms = new Map<string, { periodInMinutes?: number }>();
  let busy: string[] = [];
  let pages: string[] = [];
  let reloads = 0;
  let clock = 1_000;
  const make = (v = version) =>
    new UpdateWaiter({
      busy: () => busy,
      pages: async () => pages,
      reload: () => void reloads++,
      alarms: {
        get: async (name) => alarms.get(name),
        create: (name, info) => void alarms.set(name, info),
        clear: async (name) => alarms.delete(name),
      },
      load: async () => pending,
      save: async (p) => {
        pending = p;
      },
      version: v,
      now: () => clock,
    });
  return {
    waiter: make(),
    make,
    alarms,
    setBusy: (b: string[]) => (busy = b),
    setPages: (p: string[]) => (pages = p),
    reloads: () => reloads,
    pending: () => pending,
    tick: (ms: number) => (clock += ms),
  };
}

describe("a new version waits for the work under way", () => {
  it("reloads at once when nothing runs", async () => {
    const t = setup();
    await t.waiter.available("0.4.1");
    expect(t.reloads()).toBe(1);
    expect(t.alarms.has(UPDATE_ALARM)).toBe(false);
  });

  it("waits for the worker's own work, looking again every minute", async () => {
    const t = setup();
    t.setBusy(["keep"]);
    await t.waiter.available("0.4.1");
    expect(t.reloads()).toBe(0);
    expect(t.alarms.get(UPDATE_ALARM)).toMatchObject({ periodInMinutes: 1 });
    t.setBusy([]);
    await t.waiter.check();
    expect(t.reloads()).toBe(1);
    expect(t.alarms.has(UPDATE_ALARM)).toBe(false);
  });

  it("asks the pages each time, so a worker that restarted still knows Make holds work", async () => {
    const t = setup();
    t.setPages(["make"]);
    await t.waiter.available("0.4.1");
    // A new worker (Chrome stopped the idle one) knows nothing but what it asks.
    expect(await t.make().check()).toEqual(["make"]);
    expect(t.reloads()).toBe(0);
    t.setPages([]);
    await t.make().check();
    expect(t.reloads()).toBe(1);
  });

  it("does not reload in a loop when the reload brings the same version", async () => {
    const t = setup();
    await t.waiter.available("0.4.1");
    expect(t.reloads()).toBe(1);
    // Back on 0.4.0: the store withdrew 0.4.1.
    await t.make().check();
    expect(t.reloads()).toBe(1);
    t.tick(RETRY_RELOAD_MS);
    await t.make().check();
    expect(t.reloads()).toBe(2);
    await t.make().check();
    expect(t.reloads()).toBe(2);
    expect(t.pending()).toBeUndefined();
  });

  it("forgets an update the browser applied by itself", async () => {
    const t = setup("0.4.1");
    t.setBusy(["sync"]);
    await t.waiter.available("0.4.1");
    expect(t.pending()).toBeUndefined();
    expect(t.reloads()).toBe(0);
  });

  it("does nothing when no update waits", async () => {
    const t = setup();
    expect(await t.waiter.check()).toEqual([]);
    expect(t.reloads()).toBe(0);
  });

  it("compares versions by number", () => {
    expect(newer("0.4.10", "0.4.9")).toBe(true);
    expect(newer("0.4", "0.4.0")).toBe(false);
    expect(newer("0.3.9", "0.4.0")).toBe(false);
  });
});

describe("a page's hold", () => {
  beforeEach(() => resetHolds());
  const runtime = () => {
    const listeners: ((m: unknown) => Promise<string[]> | undefined)[] = [];
    const sent: unknown[] = [];
    return {
      onMessage: { addListener: (l: (m: unknown) => Promise<string[]> | undefined) => void listeners.push(l) },
      sendMessage: async (m: unknown) => void sent.push(m),
      ask: () => listeners.map((l) => l({ type: UPDATE_ASK_MESSAGE })).find(Boolean),
      sent,
    };
  };

  it("answers the worker while it holds, stays silent after, and says when it let go", async () => {
    const r = runtime();
    const a = holdUpdate("make", r);
    const b = holdUpdate("export", r);
    expect(await r.ask()).toEqual(["make", "export"]);
    a();
    expect(await r.ask()).toEqual(["export"]);
    expect(r.sent).toEqual([]);
    b();
    b();
    expect(r.ask()).toBeUndefined();
    expect(r.sent).toEqual([{ type: UPDATE_RELEASED_MESSAGE }]);
  });
});
