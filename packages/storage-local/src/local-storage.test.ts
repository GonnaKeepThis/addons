import { CAPTURE_SCHEMA_VERSION, type Capture, sha256Hex } from "@gonnakeepthis/core";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { LocalStorageProvider } from "./local-storage";

function provider(): LocalStorageProvider {
  return new LocalStorageProvider({ name: "test", indexedDB: new IDBFactory(), IDBKeyRange });
}

async function capture(id: string, bytes: string, createdAt: string): Promise<[Capture, Blob]> {
  const file = new Blob([bytes], { type: "image/png" });
  const contentHash = await sha256Hex(file);
  return [
    {
      schemaVersion: CAPTURE_SCHEMA_VERSION,
      id,
      contentHash,
      createdAt,
      updatedAt: createdAt,
      media: { mimeType: "image/png", byteSize: file.size, animated: false, stored: "file" },
      source: {
        site: "reddit",
        permalink: `https://www.reddit.com/r/test/comments/${id}/`,
        originalMediaUrl: `https://i.redd.it/${id}.png`,
        nsfw: false,
      },
      context: { replies: [] },
      user: { tags: ["a"], favourite: false },
      sightings: [],
      usage: { count: 0, recent: [] },
    },
    file,
  ];
}

describe("LocalStorageProvider", () => {
  it("round-trips files as blobs", async () => {
    const store = provider();
    const [c, file] = await capture("c1", "hello", "2026-11-27T10:00:00.000Z");
    await store.putFile(c.contentHash, file);
    const back = await store.getFile(c.contentHash);
    expect(back).toBeInstanceOf(Blob);
    expect(await back?.text()).toBe("hello");
    expect(await store.hasFile(c.contentHash)).toBe(true);
    await store.deleteFile(c.contentHash);
    expect(await store.getFile(c.contentHash)).toBeUndefined();
  });

  it("keeps thumbnails per file and drops them with the file", async () => {
    const store = provider();
    const [c, file] = await capture("c1", "hello", "2026-11-27T10:00:00.000Z");
    await store.putFile(c.contentHash, file);
    await store.putThumbnail(c.contentHash, new Blob(["thumb"], { type: "image/webp" }));
    expect(await (await store.getThumbnail(c.contentHash))?.text()).toBe("thumb");
    expect(await store.thumbnailHashes()).toEqual(new Set([c.contentHash]));
    await store.deleteFile(c.contentHash);
    expect(await store.getThumbnail(c.contentHash)).toBeUndefined();
  });

  it("stores thumbnails as bytes, and rewrites ones stored as Blobs when read", async () => {
    const factory = new IDBFactory();
    const store = new LocalStorageProvider({ name: "thumbs", indexedDB: factory, IDBKeyRange });
    const [a] = await capture("a", "a", "2026-11-27T10:00:00.000Z");
    const [b] = await capture("b", "b", "2026-11-27T11:00:00.000Z");
    await store.putThumbnail(a.contentHash, new Blob(["new"], { type: "image/webp" }));
    expect(await store.count()).toBe(0);
    // A row as builds before stored it.
    const raw = await new Promise<IDBDatabase>((ok) => {
      const req = factory.open("thumbs");
      req.onsuccess = () => ok(req.result);
    });
    await new Promise<void>((ok) => {
      const tx = raw.transaction("thumbs", "readwrite");
      tx.objectStore("thumbs").put({ contentHash: b.contentHash, thumb: new Blob(["old"], { type: "image/jpeg" }) });
      tx.oncomplete = () => ok();
    });
    const both = await store.getThumbnails([a.contentHash, b.contentHash, "f".repeat(64)]);
    expect(await both.get(a.contentHash)?.text()).toBe("new");
    expect(both.get(a.contentHash)?.type).toBe("image/webp");
    expect(await both.get(b.contentHash)?.text()).toBe("old");
    expect(both.has("f".repeat(64))).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    const row = await new Promise<{ bytes?: ArrayBuffer; type?: string }>((ok) => {
      const req = raw.transaction("thumbs").objectStore("thumbs").get(b.contentHash);
      req.onsuccess = () => ok(req.result);
    });
    expect(row.bytes && new TextDecoder().decode(row.bytes)).toBe("old");
    expect(row.type).toBe("image/jpeg");
    raw.close();
  });

  it("lists newest first, ties by id, and counts without reading", async () => {
    const store = provider();
    const at = "2026-11-27T10:00:00.000Z";
    for (const [id, when] of [["b", at], ["c", "2026-11-28T10:00:00.000Z"], ["a", at]] as const) {
      const [c] = await capture(id, id, when);
      await store.putCapture(c);
    }
    expect((await store.listCaptures()).map((c) => c.id)).toEqual(["c", "b", "a"]);
    expect(await store.count()).toBe(3);
  });

  it("rejects a key that is not a content hash", async () => {
    await expect(provider().putFile("nope", new Blob(["x"]))).rejects.toThrow();
  });

  it("stores, lists newest first and deletes captures", async () => {
    const store = provider();
    const [older] = await capture("old", "1", "2026-11-01T10:00:00.000Z");
    const [newer] = await capture("new", "2", "2026-11-20T10:00:00.000Z");
    await store.putCapture(older);
    await store.putCapture(newer);
    expect((await store.listCaptures()).map((c) => c.id)).toEqual(["new", "old"]);
    expect((await store.getCapture("old"))?.user.tags).toEqual(["a"]);
    expect(await store.capturesWithHash(older.contentHash)).toHaveLength(1);
    await store.deleteCapture("old");
    expect(await store.getCapture("old")).toBeUndefined();
    expect(await store.listCaptures()).toHaveLength(1);
  });

  it("validates records on write", async () => {
    const [c] = await capture("bad", "x", "2026-11-27T10:00:00.000Z");
    await expect(provider().putCapture({ ...c, contentHash: "zz" })).rejects.toThrow();
  });

  it("keeps records it cannot read aside, and never overwrites a newer one", async () => {
    const store = provider();
    const [c] = await capture("ok", "1", "2026-11-01T10:00:00.000Z");
    await store.putCapture(c);
    await store.putRawForTest({ ...c, id: "future", schemaVersion: CAPTURE_SCHEMA_VERSION + 1, shiny: true });
    await store.putRawForTest({ ...c, id: "broken", contentHash: "zz" });

    expect((await store.listCaptures()).map((x) => x.id)).toEqual(["ok"]);
    const unreadable = await store.listUnreadable();
    expect(unreadable.map((u) => [u.id, u.reason]).sort()).toEqual([
      ["broken", "invalid"],
      ["future", "newer"],
    ]);
    await expect(store.putCapture({ ...c, id: "future" })).rejects.toThrow(/newer version/);
    // A damaged row may be repaired by writing a valid record over it.
    await store.putCapture({ ...c, id: "broken" });
    expect(await store.getCapture("broken")).toBeDefined();
  });

  it("applies changes to the stored copy atomically and announces them", async () => {
    const changes: unknown[] = [];
    const store = new LocalStorageProvider({ name: "upd", indexedDB: new IDBFactory(), IDBKeyRange, onChange: (c) => changes.push(c) });
    const [c] = await capture("u", "1", "2026-11-01T10:00:00.000Z");
    await store.putCapture(c);
    // Two writers that each started from the same snapshot: both changes survive.
    await Promise.all([
      store.updateCapture("u", (x) => ({ ...x, user: { ...x.user, tags: [...x.user.tags, "mine"] } })),
      store.updateCapture("u", (x) => ({ ...x, perceptualHash: "0123456789abcdef" })),
    ]);
    const back = await store.getCapture("u");
    expect(back?.user.tags).toEqual(["a", "mine"]);
    expect(back?.perceptualHash).toBe("0123456789abcdef");
    // No change, no write and no announcement.
    expect(await store.updateCapture("u", () => undefined)).toEqual(back);
    expect(await store.updateCapture("missing", (x) => x)).toBeUndefined();
    expect(changes).toEqual([
      { kind: "upsert", ids: ["u"] },
      { kind: "upsert", ids: ["u"] },
      { kind: "upsert", ids: ["u"] },
    ]);
    await expect(store.updateCapture("u", (x) => ({ ...x, id: "other" }))).rejects.toThrow(/id/);
  });

  it("clears everything", async () => {
    const store = provider();
    const [c, file] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
    await store.putFile(c.contentHash, file);
    await store.putCapture(c);
    await store.clear();
    expect(await store.listCaptures()).toEqual([]);
    expect(await store.getFile(c.contentHash)).toBeUndefined();
  });

  it("clears only when the check agrees, and gives the library a new birth id", async () => {
    const store = provider();
    const [c, file] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
    await store.putFile(c.contentHash, file);
    await store.putCapture(c);
    const born = await store.birth();
    expect(await store.clearIf(() => false)).toBe(false);
    expect((await store.listCaptures()).map((x) => x.id)).toEqual(["c1"]);
    expect(await store.birth()).toBe(born);
    let seen: string[] = [];
    expect(await store.clearIf((all, bad) => ((seen = all.map((x) => x.id)), bad === 0))).toBe(true);
    expect(seen).toEqual(["c1"]);
    expect(await store.listCaptures()).toEqual([]);
    expect(await store.getFile(c.contentHash)).toBeUndefined();
    expect(await store.birth()).not.toBe(born);
  });

  it("shows the check files no record points at (a keep half done)", async () => {
    const store = provider();
    const [c, file] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
    await store.putFile(c.contentHash, file);
    let files: readonly string[] = [];
    expect(await store.clearIf((all, _bad, f) => ((files = f), all.length === 0 && f.length === 0))).toBe(false);
    expect(files).toEqual([c.contentHash]);
    expect(await store.getFile(c.contentHash)).toBeDefined();
  });

  it("counts unreadable records for the check", async () => {
    const store = provider();
    await store.putRawForTest({ id: "odd", schemaVersion: 999 });
    let unreadable = -1;
    expect(await store.clearIf((_all, bad) => ((unreadable = bad), bad === 0))).toBe(false);
    expect(unreadable).toBe(1);
    expect(await store.count()).toBe(1);
  });
});

describe("LocalStorageProvider job store", () => {
  const job = (id: string, notBefore: string) => ({
    id,
    status: "queued" as const,
    force: false,
    attempts: 0,
    notBefore,
    createdAt: notBefore,
    updatedAt: notBefore,
  });

  it("claims due jobs once, oldest first, and leases them", async () => {
    const store = provider();
    await store.jobs.put(job("b", "2026-11-27T10:00:02.000Z"));
    await store.jobs.put(job("a", "2026-11-27T10:00:01.000Z"));
    await store.jobs.put(job("later", "2026-11-27T12:00:00.000Z"));
    const now = new Date("2026-11-27T11:00:00.000Z");

    const [first, second, third] = await Promise.all([
      store.jobs.claimNext(now, 60_000),
      store.jobs.claimNext(now, 60_000),
      store.jobs.claimNext(now, 60_000),
    ]);
    expect([first?.id, second?.id].sort()).toEqual(["a", "b"]);
    expect(third).toBeUndefined();
    expect((await store.jobs.get("a"))?.status).toBe("running");

    // An abandoned lease becomes claimable again and counts as an attempt.
    const reclaimed = await store.jobs.claimNext(new Date("2026-11-27T11:01:01.000Z"), 60_000);
    expect(reclaimed?.attempts).toBe(1);
  });
});

describe("removing a record with its file", () => {
  it("takes the file and thumbnail only with the last record that points at them, in one step", async () => {
    const store = provider();
    const [a, file] = await capture("a", "same", "2026-11-27T10:00:00.000Z");
    await store.putFile(a.contentHash, file);
    await store.putThumbnail(a.contentHash, new Blob(["t"], { type: "image/webp" }));
    await store.putCapture(a);
    await store.putCapture({ ...a, id: "b" });
    expect(await store.removeCapture("a")).toMatchObject({ fileRemoved: false, capture: { id: "a" } });
    expect(await store.getFile(a.contentHash)).toBeDefined();
    expect(await store.removeCapture("b")).toMatchObject({ fileRemoved: true });
    expect(await store.getFile(a.contentHash)).toBeUndefined();
    expect(await store.getThumbnail(a.contentHash)).toBeUndefined();
    expect(await store.removeCapture("b")).toBeUndefined();
  });

  it("keeps a file a record this version cannot read still points at", async () => {
    const store = provider();
    const [a, file] = await capture("a", "kept by newer", "2026-11-27T10:00:00.000Z");
    await store.putFile(a.contentHash, file);
    await store.putCapture(a);
    await store.putRawForTest({ ...a, id: "newer", schemaVersion: 999 });
    expect((await store.removeCapture("a"))?.fileRemoved).toBe(false);
    expect(await store.orphanFiles()).toEqual([]);
  });

  it("finds files and thumbnails no record points at, and removes them only if that is still so", async () => {
    const store = provider();
    const [a, file] = await capture("a", "orphan", "2026-11-27T10:00:00.000Z");
    const [b, fileB] = await capture("b", "kept", "2026-11-27T10:00:00.000Z");
    await store.putFile(a.contentHash, file);
    await store.putThumbnail("c".repeat(64), new Blob(["t"]));
    await store.putFile(b.contentHash, fileB);
    await store.putCapture(b);
    expect((await store.orphanFiles()).sort()).toEqual([a.contentHash, "c".repeat(64)].sort());
    // The keep finished meanwhile: its file stays.
    await store.putCapture(a);
    expect(await store.removeOrphans([a.contentHash, "c".repeat(64)])).toEqual(["c".repeat(64)]);
    expect(await store.getFile(a.contentHash)).toBeDefined();
    expect(await store.orphanFiles()).toEqual([]);
  });
});
