import { type Capture, saveDraft } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { describe, expect, it } from "vitest";
import { readMissingText, unread } from "./read-text";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function keep(storage: MemoryStorage, n: number, createdAt: string): Promise<Capture> {
  const { capture } = await saveDraft(
    {
      file: new Blob([new Uint8Array([...PNG, n])], { type: "image/png" }),
      source: { site: "reddit", permalink: `https://www.reddit.com/r/x/comments/${n}/`, originalMediaUrl: `https://i.redd.it/${n}.png`, nsfw: false },
      context: { replies: [] },
    },
    storage,
  );
  const dated = { ...capture, createdAt };
  await storage.putCapture(dated);
  return dated;
}

const frame = { data: new Uint8ClampedArray(4), width: 1, height: 1 };

describe("reading the words on kept pictures", () => {
  it("reads newest first, a batch at a time, and stores the words with the reader's name", async () => {
    const storage = new MemoryStorage();
    const old = await keep(storage, 1, "2026-11-01T00:00:00.000Z");
    const recent = await keep(storage, 2, "2026-12-01T00:00:00.000Z");
    const order: string[] = [];
    const deps = {
      reader: "r1",
      frames: async (_: Blob, c: Capture) => (order.push(c.id), [frame]),
      read: async () => "WHEN THE TESTS PASS",
    };
    expect(await readMissingText(storage, deps, 1)).toBe(1);
    expect(order).toEqual([recent.id]);
    expect((await storage.getCapture(recent.id))?.pictureText).toEqual({ text: "WHEN THE TESTS PASS", reader: "r1" });
    // The edit is stamped like any other, so sync merges it field by field.
    expect((await storage.getCapture(recent.id))?.clock?.pictureText).toBeDefined();
    expect(await readMissingText(storage, deps, 5)).toBe(1);
    expect(order).toEqual([recent.id, old.id]);
    expect(await readMissingText(storage, deps, 5)).toBe(0);
    // A better reader reads everything again.
    expect(unread(await storage.listCaptures(), "r2")).toHaveLength(2);
  });

  it("marks a picture it cannot decode as read with no words, but a failing reader marks nothing", async () => {
    const storage = new MemoryStorage();
    const c = await keep(storage, 1, "2026-12-01T00:00:00.000Z");
    const broken = { reader: "r1", frames: async () => [frame], read: async (): Promise<string> => Promise.reject(new Error("no wasm")) };
    await expect(readMissingText(storage, broken)).rejects.toThrow("no wasm");
    expect((await storage.getCapture(c.id))?.pictureText).toBeUndefined();

    const undecodable = { reader: "r1", frames: async () => Promise.reject(new Error("bad file")), read: async () => "never" };
    expect(await readMissingText(storage, undecodable)).toBe(1);
    expect((await storage.getCapture(c.id))?.pictureText).toEqual({ text: "", reader: "r1" });
  });

  it("leaves link-only items and files not here yet, and keeps an edit made while it read", async () => {
    const storage = new MemoryStorage();
    const c = await keep(storage, 1, "2026-12-01T00:00:00.000Z");
    const link = await keep(storage, 2, "2026-12-02T00:00:00.000Z");
    await storage.putCapture({ ...link, media: { ...link.media, stored: "link" } });
    const missing = await keep(storage, 3, "2026-12-03T00:00:00.000Z");
    await storage.deleteFile(missing.contentHash);
    const deps = {
      reader: "r1",
      frames: async () => [frame],
      read: async () => {
        // The person tags it while it is being read.
        const now = (await storage.getCapture(c.id))!;
        await storage.putCapture({ ...now, user: { ...now.user, tags: ["deploy"] } });
        return "DEPLOY ON FRIDAY";
      },
    };
    expect(await readMissingText(storage, deps)).toBe(1);
    const after = await storage.getCapture(c.id);
    expect(after?.user.tags).toEqual(["deploy"]);
    expect(after?.pictureText?.text).toBe("DEPLOY ON FRIDAY");
    expect((await storage.getCapture(link.id))?.pictureText).toBeUndefined();
    expect((await storage.getCapture(missing.id))?.pictureText).toBeUndefined();
  });
});
