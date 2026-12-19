import { buildCapture, type Capture } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import type { TrashRow } from "@gonnakeepthis/storage-local";
import { describe, expect, it } from "vitest";
import { removedInMemory } from "@gonnakeepthis/library";
import type { Bin } from "./trash";
import { Unkeeper } from "./unkeep";

/** A real record of the file "x"; its hash is the file's. */
async function kept(storage: MemoryStorage, id: string): Promise<Capture> {
  const file = new Blob(["x"], { type: "image/png" });
  const c = await buildCapture({ file, source: { site: "reddit", permalink: "https://www.reddit.com/r/x/comments/a/b/", originalMediaUrl: `https://i.redd.it/${id}.png`, nsfw: false }, context: { replies: [] } });
  const record = { ...c, id };
  await storage.putCapture(record);
  await storage.putFile(record.contentHash, file);
  return record;
}

function memoryBin(): Bin & { rows: Map<string, TrashRow> } {
  const rows = new Map<string, TrashRow>();
  return {
    rows,
    put: async (row) => void rows.set(row.id, row),
    get: async (id) => rows.get(id),
    remove: async (ids) => void ids.forEach((id) => rows.delete(id)),
  };
}

describe("Unkeeper", () => {
  it("takes a picture and its file out into Recently removed, and Undo puts both back, even from a new worker", async () => {
    const storage = new MemoryStorage();
    const { contentHash: h1 } = await kept(storage, "a");
    const removed = removedInMemory();
    const bin = memoryBin();
    const unkeeper = new Unkeeper(() => storage, () => removed, () => bin);
    expect(await unkeeper.unkeep("a")).toEqual({ ok: true });
    // Noted, so no import brings it back by itself.
    expect(removed.all.has(h1)).toBe(true);
    expect(await storage.getCapture("a")).toBeUndefined();
    expect(await storage.getFile(h1)).toBeUndefined();
    expect(bin.rows.get("a")?.reason).toBe("here");
    expect(await bin.rows.get("a")?.file?.text()).toBe("x");
    // The worker slept: a new one still undoes it.
    const later = new Unkeeper(() => storage, () => removed, () => bin);
    expect(await later.undo("a")).toEqual({ ok: true });
    expect((await storage.getCapture("a"))?.id).toBe("a");
    expect(await storage.getFile(h1)).toBeDefined();
    // Taken back: an import may bring it again.
    expect(removed.all.has(h1)).toBe(false);
    expect(bin.rows.size).toBe(0);
    // Once only.
    expect((await later.undo("a")).ok).toBe(false);
  });

  it("keeps a file another record still uses, and says so for an id it does not have", async () => {
    const storage = new MemoryStorage();
    const { contentHash: h1 } = await kept(storage, "a");
    await kept(storage, "b");
    const unkeeper = new Unkeeper(() => storage, undefined, () => memoryBin());
    await unkeeper.unkeep("a");
    expect(await storage.getFile(h1)).toBeDefined();
    expect((await unkeeper.unkeep("nope")).ok).toBe(false);
  });

  it("keeps the record alone in the trash when the disk has no room for a second copy of the file", async () => {
    const storage = new MemoryStorage();
    await kept(storage, "a");
    const b = memoryBin();
    const full: Bin = { ...b, put: async (row) => (row.file ? Promise.reject(new DOMException("full", "QuotaExceededError")) : b.put(row)) };
    expect(await new Unkeeper(() => storage, undefined, () => full).unkeep("a")).toEqual({ ok: true });
    expect(await storage.getCapture("a")).toBeUndefined();
    expect(b.rows.get("a")?.file).toBeUndefined();
  });

  it("removes nothing when the trash cannot take it", async () => {
    const storage = new MemoryStorage();
    const { contentHash: h1 } = await kept(storage, "a");
    const full: Bin = { ...memoryBin(), put: async () => Promise.reject(new Error("IndexedDB closed")) };
    const unkeeper = new Unkeeper(() => storage, undefined, () => full);
    await expect(unkeeper.unkeep("a")).rejects.toThrow("closed");
    expect(await storage.getCapture("a")).toBeDefined();
    expect(await storage.getFile(h1)).toBeDefined();
  });
});
