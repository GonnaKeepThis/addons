import { describe, expect, it, vi } from "vitest";
import { batchedThumbnails } from "./images";

describe("batchedThumbnails", () => {
  it("reads the thumbnails asked for in one turn together", async () => {
    const getThumbnails = vi.fn(async (hashes: readonly string[]) => new Map(hashes.filter((h) => h !== "x").map((h) => [h, new Blob([h])])));
    const get = batchedThumbnails({ getThumbnail: async () => undefined, getThumbnails });
    const [a, b, x, a2] = await Promise.all([get("a"), get("b"), get("x"), get("a")]);
    expect(await a?.text()).toBe("a");
    expect(await b?.text()).toBe("b");
    expect(x).toBeUndefined();
    expect(a2).toBe(a);
    expect(getThumbnails).toHaveBeenCalledTimes(1);
    expect(getThumbnails).toHaveBeenCalledWith(["a", "b", "x"]);
    await get("c");
    expect(getThumbnails).toHaveBeenCalledTimes(2);
  });

  it("uses single reads where there is no bulk read", async () => {
    const get = batchedThumbnails({ getThumbnail: async (h) => new Blob([h]) });
    expect(await (await get("a"))?.text()).toBe("a");
  });
});
