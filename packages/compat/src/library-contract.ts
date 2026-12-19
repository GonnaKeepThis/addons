import { CAPTURE_SCHEMA_VERSION, type Capture, type EnrichmentJob, type LocalLibrary, saveDraft, sha256Hex } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";

/**
 * What every library kept on a device must do, whichever store keeps it:
 * the add-on's IndexedDB (storage-local) runs this suite here, and a store
 * kept elsewhere (a folder of files with an index, say) runs it where it
 * lives. A store passes it or it does not hold the library.
 */

export type ContractStore = LocalLibrary & { putRawForTest(row: unknown): Promise<void> };
export type LibraryChangeLike = { kind: string; ids?: string[] };

/**
 * A fresh, empty place to keep a library. `open` gives one store over it;
 * calling it again gives another over the same data, as a second window or
 * extension context would have.
 */
export type ContractPlace = () => Promise<{ open(onChange?: (change: LibraryChangeLike) => void): ContractStore }>;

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

const job = (id: string, notBefore: string): EnrichmentJob => ({ id, status: "queued", force: false, attempts: 0, notBefore, createdAt: notBefore, updatedAt: notBefore });

export function libraryContract(name: string, place: ContractPlace): void {
  const fresh = async (onChange?: (change: LibraryChangeLike) => void) => (await place()).open(onChange);

  describe(`${name}: the library contract`, () => {
    it("round-trips files as blobs, with their type", async () => {
      const store = await fresh();
      const [c, file] = await capture("c1", "hello", "2026-11-27T10:00:00.000Z");
      await store.putFile(c.contentHash, file);
      await store.putFile(c.contentHash, file);
      const back = await store.getFile(c.contentHash);
      expect(back).toBeInstanceOf(Blob);
      expect(back?.type).toBe("image/png");
      expect(await back?.text()).toBe("hello");
      expect(await store.hasFile(c.contentHash)).toBe(true);
      await store.deleteFile(c.contentHash);
      expect(await store.getFile(c.contentHash)).toBeUndefined();
      expect(await store.hasFile(c.contentHash)).toBe(false);
    });

    it("refuses a file key that is not a content hash", async () => {
      const store = await fresh();
      await expect(store.putFile("nope", new Blob(["x"]))).rejects.toThrow();
      await expect(store.putFile("../../etc/passwd", new Blob(["x"]))).rejects.toThrow();
    });

    it("keeps thumbnails per file and drops them with the file", async () => {
      const store = await fresh();
      const [c, file] = await capture("c1", "hello", "2026-11-27T10:00:00.000Z");
      await store.putFile(c.contentHash, file);
      await store.putThumbnail(c.contentHash, new Blob(["thumb"], { type: "image/webp" }));
      const thumb = await store.getThumbnail(c.contentHash);
      expect(await thumb?.text()).toBe("thumb");
      expect(thumb?.type).toBe("image/webp");
      expect(await store.thumbnailHashes()).toEqual(new Set([c.contentHash]));
      const many = await store.getThumbnails([c.contentHash, "f".repeat(64)]);
      expect([...many.keys()]).toEqual([c.contentHash]);
      await store.deleteFile(c.contentHash);
      expect(await store.getThumbnail(c.contentHash)).toBeUndefined();
    });

    it("lists newest first, ties by id, and counts", async () => {
      const store = await fresh();
      const at = "2026-11-27T10:00:00.000Z";
      for (const [id, when] of [["b", at], ["c", "2026-11-28T10:00:00.000Z"], ["a", at]] as const) {
        const [c] = await capture(id, id, when);
        await store.putCapture(c);
      }
      expect((await store.listCaptures()).map((c) => c.id)).toEqual(["c", "b", "a"]);
      expect(await store.count()).toBe(3);
    });

    it("stores, finds by hash and deletes records", async () => {
      const store = await fresh();
      const [older] = await capture("old", "1", "2026-11-01T10:00:00.000Z");
      const [newer] = await capture("new", "2", "2026-11-20T10:00:00.000Z");
      await store.putCapture(older);
      await store.putCapture(newer);
      expect((await store.getCapture("old"))?.user.tags).toEqual(["a"]);
      expect((await store.capturesWithHash(older.contentHash)).map((c) => c.id)).toEqual(["old"]);
      // A second record over the same file (a replaced original keeps its first id).
      await store.putCapture({ ...newer, id: "same-file", contentHash: older.contentHash });
      expect((await store.capturesWithHash(older.contentHash)).map((c) => c.id).sort()).toEqual(["old", "same-file"]);
      await store.deleteCapture("old");
      expect(await store.getCapture("old")).toBeUndefined();
      expect(await store.listCaptures()).toHaveLength(2);
    });

    it("validates records on write", async () => {
      const store = await fresh();
      const [c] = await capture("bad", "x", "2026-11-27T10:00:00.000Z");
      await expect(store.putCapture({ ...c, contentHash: "zz" })).rejects.toThrow();
      expect(await store.count()).toBe(0);
    });

    it("keeps records it cannot read aside, and never overwrites a newer one", async () => {
      const store = await fresh();
      const [c] = await capture("ok", "1", "2026-11-01T10:00:00.000Z");
      await store.putCapture(c);
      await store.putRawForTest({ ...c, id: "future", schemaVersion: CAPTURE_SCHEMA_VERSION + 1, shiny: true });
      await store.putRawForTest({ ...c, id: "broken", contentHash: "zz" });
      expect((await store.listCaptures()).map((x) => x.id)).toEqual(["ok"]);
      expect(await store.count()).toBe(3);
      const unreadable = await store.listUnreadable();
      expect(unreadable.map((u) => [u.id, u.reason]).sort()).toEqual([
        ["broken", "invalid"],
        ["future", "newer"],
      ]);
      await expect(store.putCapture({ ...c, id: "future" })).rejects.toThrow(/newer version/);
      await expect(store.updateCapture("future", (x) => x)).rejects.toThrow(/cannot be edited/);
      // A damaged row may be repaired by writing a valid record over it.
      await store.putCapture({ ...c, id: "broken" });
      expect(await store.getCapture("broken")).toBeDefined();
      // The newer one is still there as it was.
      expect((await store.listUnreadable()).map((u) => u.id)).toEqual(["future"]);
    });

    it("applies changes to the stored copy atomically and announces them", async () => {
      const changes: LibraryChangeLike[] = [];
      const store = await fresh((c) => changes.push(c));
      const [c] = await capture("u", "1", "2026-11-01T10:00:00.000Z");
      await store.putCapture(c);
      await Promise.all([
        store.updateCapture("u", (x) => ({ ...x, user: { ...x.user, tags: [...x.user.tags, "mine"] } })),
        store.updateCapture("u", (x) => ({ ...x, perceptualHash: "0123456789abcdef" })),
      ]);
      const back = await store.getCapture("u");
      expect(back?.user.tags).toEqual(["a", "mine"]);
      expect(back?.perceptualHash).toBe("0123456789abcdef");
      expect(await store.updateCapture("u", () => undefined)).toEqual(back);
      expect(await store.updateCapture("missing", (x) => x)).toBeUndefined();
      expect(changes).toEqual([
        { kind: "upsert", ids: ["u"] },
        { kind: "upsert", ids: ["u"] },
        { kind: "upsert", ids: ["u"] },
      ]);
      await expect(store.updateCapture("u", (x) => ({ ...x, id: "other" }))).rejects.toThrow(/id/);
      await store.deleteCapture("u");
      expect(changes.at(-1)).toEqual({ kind: "delete", ids: ["u"] });
    });

    it("two windows editing one record at once both keep their change", async () => {
      const where = await place();
      const a = where.open();
      const b = where.open();
      const [c] = await capture("w", "1", "2026-11-01T10:00:00.000Z");
      await a.putCapture(c);
      await Promise.all(
        Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).updateCapture("w", (x) => ({ ...x, user: { ...x.user, tags: [...x.user.tags, `t${i}`] } }))),
      );
      expect((await b.getCapture("w"))?.user.tags.sort()).toEqual(["a", "t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"]);
    });

    it("keeps one birth id while its data lives", async () => {
      const where = await place();
      const [x, y] = await Promise.all([where.open().birth(), where.open().birth()]);
      expect(x).toBe(y);
      expect(await (await fresh()).birth()).not.toBe(x);
    });

    it("saves a new keep end to end", async () => {
      const store = await fresh();
      const file = new Blob([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3])], { type: "image/gif" });
      const { capture: kept } = await saveDraft(
        {
          file,
          source: { site: "reddit", permalink: "https://www.reddit.com/r/reactiongifs/comments/x/", originalMediaUrl: "https://i.redd.it/x.gif", nsfw: false, community: "r/reactiongifs" },
          context: { replies: [], postTitle: "This is fine" },
        },
        store,
      );
      expect((await store.getCapture(kept.id))?.contentHash).toBe(kept.contentHash);
      expect(await (await store.getFile(kept.contentHash))?.arrayBuffer()).toEqual(await file.arrayBuffer());
    });

    it("clears everything", async () => {
      const changes: LibraryChangeLike[] = [];
      const store = await fresh((c) => changes.push(c));
      const [c, file] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
      await store.putFile(c.contentHash, file);
      await store.putCapture(c);
      await store.putThumbnail(c.contentHash, new Blob(["t"]));
      await store.jobs.put(job("c1", "2026-11-27T10:00:00.000Z"));
      await store.clear();
      expect(await store.listCaptures()).toEqual([]);
      expect(await store.getFile(c.contentHash)).toBeUndefined();
      expect(await store.thumbnailHashes()).toEqual(new Set());
      expect(await store.jobs.list()).toEqual([]);
      expect(changes.at(-1)).toEqual({ kind: "reset" });
    });

    it("clears only when allowed, after seeing every record, with a new birth id", async () => {
      const changes: LibraryChangeLike[] = [];
      const store = await fresh((c) => changes.push(c));
      const [c, file] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
      await store.putFile(c.contentHash, file);
      await store.putCapture(c);
      await store.putRawForTest({ ...c, id: "future", schemaVersion: CAPTURE_SCHEMA_VERSION + 1 });
      const birth = await store.birth();
      let seen: string[] = [];
      expect(await store.clearIf((all, bad) => ((seen = all.map((x) => x.id)), bad === 0))).toBe(false);
      expect(seen).toEqual(["c1"]);
      expect(await store.count()).toBe(2);
      expect(await store.birth()).toBe(birth);
      expect(await store.clearIf(() => true)).toBe(true);
      expect(await store.count()).toBe(0);
      expect(await store.getFile(c.contentHash)).toBeUndefined();
      expect(await store.birth()).not.toBe(birth);
      expect(changes.at(-1)).toEqual({ kind: "reset" });
    });

    it("clearIf shows the check files no record points at (a keep half done)", async () => {
      const store = await fresh();
      const [c, file] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
      await store.putFile(c.contentHash, file);
      let files: readonly string[] = [];
      expect(await store.clearIf((all, _bad, f) => ((files = f), all.length === 0 && f.length === 0))).toBe(false);
      expect(files).toEqual([c.contentHash]);
      expect(await store.getFile(c.contentHash)).toBeDefined();
    });

    it("clearIf loses nothing written by another window while it looked", async () => {
      const where = await place();
      const a = where.open();
      const b = where.open();
      const [c] = await capture("c1", "x", "2026-11-27T10:00:00.000Z");
      await a.putCapture(c);
      let first = true;
      const cleared = await a.clearIf((all) => {
        if (first) {
          first = false;
          // Another window keeps something new after the look began.
          void b.putCapture({ ...c, id: "late" });
        }
        return all.every((x) => x.id !== "late") ? all.length <= 1 : false;
      });
      await new Promise((r) => setTimeout(r, 30));
      const left = (await b.listCaptures()).map((x) => x.id);
      // Either it saw the late keep and refused, or it cleared before the keep landed; the keep is never lost unseen.
      if (cleared) expect(left).toContain("late");
      else expect(left.sort()).toEqual(["c1", "late"]);
    });

    it("claims due jobs once, oldest first, and leases them, across windows", async () => {
      const where = await place();
      const a = where.open();
      const b = where.open();
      await a.jobs.put(job("b", "2026-11-27T10:00:02.000Z"));
      await a.jobs.put(job("a", "2026-11-27T10:00:01.000Z"));
      await a.jobs.put(job("later", "2026-11-27T12:00:00.000Z"));
      const now = new Date("2026-11-27T11:00:00.000Z");
      const claims = await Promise.all([a.jobs.claimNext(now, 60_000), b.jobs.claimNext(now, 60_000), a.jobs.claimNext(now, 60_000), b.jobs.claimNext(now, 60_000)]);
      expect(claims.map((j) => j?.id).filter(Boolean).sort()).toEqual(["a", "b"]);
      expect((await b.jobs.get("a"))?.status).toBe("running");
      const reclaimed = await b.jobs.claimNext(new Date("2026-11-27T11:01:01.000Z"), 60_000);
      expect(reclaimed?.attempts).toBe(1);
      await a.jobs.delete("later");
      expect((await b.jobs.list()).map((j) => j.id).sort()).toEqual(["a", "b"]);
    });
  });
}
