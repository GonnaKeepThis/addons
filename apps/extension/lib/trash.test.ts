import { buildCapture, type Capture, personTouchedAt } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { removedInMemory } from "@gonnakeepthis/library";
import type { TrashRow } from "@gonnakeepthis/storage-local";
import { describe, expect, it } from "vitest";
import { type Bin, removeToTrash, restoreFromTrash } from "./trash";

function bin(): Bin & { rows: Map<string, TrashRow> } {
  const rows = new Map<string, TrashRow>();
  return { rows, put: async (r) => void rows.set(r.id, r), get: async (id) => rows.get(id), remove: async (ids) => void ids.forEach((id) => rows.delete(id)) };
}

async function kept(storage: MemoryStorage, bytes: string): Promise<Capture> {
  const file = new Blob([bytes], { type: "image/png" });
  const c = await buildCapture({ file, source: { site: "reddit", permalink: "https://www.reddit.com/r/x/comments/a/b/", originalMediaUrl: "https://i.redd.it/a.png", nsfw: false }, context: { replies: [] } });
  await storage.putCapture(c);
  await storage.putFile(c.contentHash, file);
  return c;
}

describe("Recently removed", () => {
  it("brings back a record whose file was not kept as a link to where it was found, and leaves one with no address", async () => {
    const storage = new MemoryStorage();
    const trash = bin();
    const c = await kept(storage, "c");
    await trash.put({ id: c.id, record: c, deletedAt: "2026-12-01T00:00:00Z", reason: "sync" });
    await trash.put({ id: "made", record: { ...c, id: "made", source: { ...c.source, originalMediaUrl: "blob:x" } }, deletedAt: "2026-12-01T00:00:00Z", reason: "here" });
    await storage.deleteCapture(c.id);
    await storage.deleteFile(c.contentHash);
    expect(await restoreFromTrash(storage, [c.id, "made"], trash)).toBe(1);
    expect((await storage.getCapture(c.id))?.media.stored).toBe("link");
    expect(trash.rows.has("made")).toBe(true);
  });

  it("puts a picture back newer than its removal, so sync brings it back everywhere, and imports may bring it again", async () => {
    const storage = new MemoryStorage();
    const trash = bin();
    const removed = removedInMemory();
    const c = await kept(storage, "a");
    await removeToTrash(storage, c.id, trash, new Date("2030-12-01T00:00:00Z"), removed);
    expect(removed.all.has(c.contentHash)).toBe(true);
    expect(await restoreFromTrash(storage, [c.id], trash, new Date("2030-12-02T00:00:00Z"), removed)).toBe(1);
    const back = (await storage.getCapture(c.id))!;
    expect(back.updatedAt).toBe("2030-12-02T00:00:00.000Z");
    // The person's act: a sync that saw the delete keeps it (personTouchedAt).
    expect(personTouchedAt(back)).toBe("2030-12-02T00:00:00.000Z");
    expect(await (await storage.getFile(c.contentHash))!.text()).toBe("a");
    expect(removed.all.has(c.contentHash)).toBe(false);
    expect(trash.rows.size).toBe(0);
  });

  it("leaves a picture kept again since as it is now", async () => {
    const storage = new MemoryStorage();
    const trash = bin();
    const c = await kept(storage, "b");
    await removeToTrash(storage, c.id, trash);
    const again = { ...c, user: { ...c.user, tags: ["kept again"] } };
    await storage.putCapture(again);
    await storage.putFile(c.contentHash, new Blob(["b"]));
    expect(await restoreFromTrash(storage, [c.id], trash)).toBe(1);
    expect((await storage.getCapture(c.id))!.user.tags).toEqual(["kept again"]);
    expect(trash.rows.size).toBe(0);
  });
});
