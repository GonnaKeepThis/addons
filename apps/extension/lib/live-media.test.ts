import { describe, expect, it, vi } from "vitest";
import { LiveCache } from "./live-media";

describe("LiveCache", () => {
  it("shares one load per key and serves repeats from memory", async () => {
    const load = vi.fn(async (key: string) => `v:${key}`);
    const cache = new LiveCache(load);
    const [a, b] = await Promise.all([cache.get("x"), cache.get("x")]);
    expect(a).toBe("v:x");
    expect(b).toBe("v:x");
    expect(await cache.get("x")).toBe("v:x");
    expect(cache.peek("x")).toBe("v:x");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("remembers failures until cleared", async () => {
    const load = vi.fn(async () => {
      throw new Error("gone");
    });
    const cache = new LiveCache<string>(load);
    expect(await cache.get("x")).toBeUndefined();
    expect(await cache.get("x")).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
    cache.clear();
    await cache.get("x");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently used and disposes it", async () => {
    const dispose = vi.fn();
    const cache = new LiveCache(async (k: string) => k, dispose, 2);
    await cache.get("a");
    await cache.get("b");
    await cache.get("a");
    await cache.get("c");
    expect(dispose).toHaveBeenCalledWith("b");
    expect(cache.peek("a")).toBe("a");
    expect(cache.peek("b")).toBeUndefined();
  });

  it("disposes a load that lands after clear", async () => {
    let finish: (v: string) => void = () => {};
    const dispose = vi.fn();
    const cache = new LiveCache((_k: string) => new Promise<string>((r) => (finish = r)), dispose);
    const pending = cache.get("a");
    cache.clear();
    finish("late");
    expect(await pending).toBeUndefined();
    expect(dispose).toHaveBeenCalledWith("late");
    expect(cache.peek("a")).toBeUndefined();
  });
});
