import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exclusive } from "./exclusive";
import { platform, setPlatform, updateValue } from "./index";
import { webExtensionPlatform } from "./web-extension";

/**
 * storage.local as the browser has it: every get and set takes a while, so
 * two read-change-writes that start together interleave unless something
 * keeps them apart.
 */
function slowStorage() {
  const data: Record<string, unknown> = {};
  const tick = () => new Promise((r) => setTimeout(r, Math.random() * 4));
  const local = {
    async get(keys: string | string[] | null) {
      await tick();
      const list = keys === null ? Object.keys(data) : typeof keys === "string" ? [keys] : keys;
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(items: Record<string, unknown>) {
      await tick();
      Object.assign(data, structuredClone(items));
    },
    async remove(keys: string | string[]) {
      await tick();
      for (const k of typeof keys === "string" ? [keys] : keys) delete data[k];
    },
  };
  return { data, local };
}

describe("one storage write at a time", () => {
  let store: ReturnType<typeof slowStorage>;
  beforeEach(() => {
    store = slowStorage();
    vi.stubGlobal("browser", { storage: { local: store.local, onChanged: { addListener() {}, removeListener() {} } } });
    setPlatform(webExtensionPlatform(false));
  });
  afterEach(() => {
    setPlatform(undefined);
    vi.unstubAllGlobals();
  });

  it("keeps every change when many land at once", async () => {
    await Promise.all(Array.from({ length: 25 }, (_, i) => updateValue("list", (v) => [...((v as number[] | undefined) ?? []), i])));
    expect((store.data.list as number[]).sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, i) => i));
  });

  it("lets no plain write land between an update's read and its write", async () => {
    await platform().storage.set({ n: 0 });
    await Promise.all([
      ...Array.from({ length: 10 }, () => updateValue("n", (v) => (v as number) + 1)),
      platform().storage.set({ n: 100 }),
      ...Array.from({ length: 10 }, () => updateValue("n", (v) => (v as number) + 1)),
    ]);
    // The plain write takes its turn after the first ten: it neither undoes a later one nor gets undone.
    expect(store.data.n).toBe(110);
  });

  it("writes nothing when the change gives back what was stored", async () => {
    await platform().storage.set({ same: { a: 1 } });
    const set = vi.spyOn(store.local, "set");
    await updateValue("same", (v) => v);
    expect(set).not.toHaveBeenCalled();
  });

  it("goes on after a change that throws", async () => {
    await expect(
      updateValue("x", () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    expect(await updateValue("x", () => 1)).toBe(1);
    expect(await exclusive(async () => "free")).toBe("free");
  });

});

describe("where the turn is a Web Lock", () => {
  afterEach(() => vi.unstubAllGlobals());
  const fakeLocks = () => {
    const names: string[] = [];
    return { names, locks: { request: async <T>(name: string, run: () => Promise<T>) => (names.push(name), run()) } };
  };

  it("uses the lock every part of the product shares in its own pages and worker", async () => {
    const { names, locks } = fakeLocks();
    vi.stubGlobal("location", { protocol: "chrome-extension:" });
    vi.stubGlobal("navigator", { locks });
    expect(await exclusive(async () => 1)).toBe(1);
    vi.stubGlobal("location", { protocol: "moz-extension:" });
    await exclusive(async () => 2);
    expect(names).toEqual(["gonnakeepthis:storage", "gonnakeepthis:storage"]);
  });

  it("never in a content script, where the lock would be the web page's", async () => {
    const { names, locks } = fakeLocks();
    vi.stubGlobal("location", { protocol: "https:" });
    vi.stubGlobal("navigator", { locks });
    expect(await exclusive(async () => 3)).toBe(3);
    expect(names).toEqual([]);
  });

  it("refuses to write unlocked in a page or the worker that has no locks", async () => {
    vi.stubGlobal("location", { protocol: "moz-extension:" });
    vi.stubGlobal("navigator", {});
    const step = vi.fn(async () => 4);
    await expect(exclusive(step)).rejects.toThrow(/no Web Locks/);
    expect(step).not.toHaveBeenCalled();
  });
});
