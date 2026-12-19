import { CAPTURE_SCHEMA_VERSION, Capture, type LocalLibrary, type ObjectStore, UploadRefusedError, replaceOriginal, saveDraft, updateCapture } from "@gonnakeepthis/core";
import { addTags, removeTag, withFavourite, withNotes, withUse } from "@gonnakeepthis/library";
import { TrashStore } from "@gonnakeepthis/storage-local";
import { S3ObjectStore } from "@gonnakeepthis/storage-s3";
import { fakeS3 } from "@gonnakeepthis/storage-s3/testing";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { beforeAll, describe, expect, it } from "vitest";
import {
  MemoryObjectStore,
  MemorySyncBaseStore,
  RemoteStorageProvider,
  RollbackError,
  fileKey,
  manifestKey,
  mergeCapture,
  mergeSet,
  readManifest,
  syncLibrary,
  type SyncBaseStore,
} from "./index";

const PREFIX = "gonnakeepthis/";
const T0 = Date.parse("2026-11-27T10:00:00.000Z");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/**
 * Where a device keeps its library and sync base. Every sync test that uses
 * device() runs once per backend it is given, so every store that keeps a
 * library holds to the same sync invariants: the add-on's IndexedDB here,
 * and any other store wherever that store lives.
 */
export interface SyncTestBackend {
  name: string;
  /** A device's library and base, empty. */
  make(name: string): { local: LocalLibrary & { putRawForTest(row: unknown): Promise<void> }; base: SyncBaseStore };
}

/**
 * The sync tests, each block once per backend in `backends`.
 */
export function syncSuite(backends: SyncTestBackend[]): void {
  let backend: SyncTestBackend = backends[0]!;

  /** A describe block once per backend. */
  function describePerStore(title: string, body: () => void): void {
    for (const b of backends) {
      describe(`${title} (${b.name})`, () => {
        beforeAll(() => {
          backend = b;
        });
        body();
      });
    }
  }

  /** One device: its own library, its own sync base, a clock we control. */
  function device(name: string) {
    const { local, base } = backend.make(name);
    let clock = T0;
    const d = {
      local,
      base,
      tick: (ms = MIN) => (clock += ms),
      now: () => new Date(clock),
      set: (t: number) => (clock = t),
      sync: (remote: ObjectStore, extra: Partial<Parameters<typeof syncLibrary>[0]> = {}) =>
        syncLibrary({ local, remote, base, prefix: PREFIX, now: d.now, ...extra }),
      async save(i: number): Promise<Capture> {
        d.tick();
        const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i, name.length])]);
        const { capture } = await saveDraft(
          {
            file,
            source: { site: "reddit", permalink: `https://reddit.com/r/x/${i}`, originalMediaUrl: `https://i.redd.it/${i}.png`, nsfw: false },
            context: { replies: [] },
          },
          local,
          { now: d.now },
        );
        return capture;
      },
      async edit(id: string, change: (c: Capture, now: Date) => Capture) {
        d.tick();
        const c = await local.getCapture(id);
        if (!c) throw new Error(`no ${id}`);
        await local.putCapture(change(c, d.now()));
      },
      async del(id: string) {
        const c = await local.getCapture(id);
        await local.deleteCapture(id);
        if (c) await local.deleteFile(c.contentHash);
      },
    };
    return d;
  }

  const ids = async (s: LocalLibrary) => (await s.listCaptures()).map((c) => c.id).sort();

  describePerStore("syncLibrary", () => {
    it("uploads a library and brings it to a fresh browser, files included", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c1 = await a.save(1);
      const c2 = await a.save(2);

      const first = await a.sync(remote);
      expect(first).toMatchObject({ pushed: 2, uploadedFiles: 2, createdRemote: true, errors: [] });
      expect(remote.objects.has(manifestKey(PREFIX))).toBe(true);
      expect(remote.objects.has(fileKey(PREFIX, c1.contentHash))).toBe(true);

      const b = device("b");
      const pulled = await b.sync(remote);
      expect(pulled).toMatchObject({ pulled: 2, downloadedFiles: 2, pushed: 0, errors: [] });
      expect(await ids(b.local)).toEqual([c1.id, c2.id].sort());
      expect(await (await b.local.getFile(c1.contentHash))?.arrayBuffer()).toEqual(
        await (await a.local.getFile(c1.contentHash))?.arrayBuffer(),
      );
    });

    it("a store that refuses every write still brings in what other devices sent, and sends it all once it takes writes again", async () => {
      const inner = new MemoryObjectStore();
      let refusing = false;
      const remote: ObjectStore = {
        id: inner.id,
        get: (k) => inner.get(k),
        head: (k) => inner.head(k),
        list: (p) => inner.list(p),
        delete: (k) => inner.delete(k),
        put: (k, body, o) => (refusing ? Promise.reject(new UploadRefusedError("full", "Storage cap exceeded.")) : inner.put(k, body, o)),
      };
      const a = device("a");
      const b = device("b");
      const kept = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      const fromB = await b.save(2);
      await b.sync(remote);

      refusing = true;
      const mine = await a.save(3);
      await a.edit(kept.id, (c, now) => addTags(c, ["here"], now));
      const round = await a.sync(remote);
      expect(round).toMatchObject({ refusedBecause: "full", manifestRefused: true, errors: [], pushed: 0 });
      expect(round.refusedUploads).toBeGreaterThan(0);
      // b's picture came in; a's own stays here.
      expect(await ids(a.local)).toEqual([kept.id, fromB.id, mine.id].sort());
      expect((await readManifest(remote, PREFIX)).manifest.captures.has(mine.id)).toBe(false);

      refusing = false;
      await a.sync(remote);
      await b.sync(remote);
      expect(await ids(b.local)).toEqual([kept.id, fromB.id, mine.id].sort());
      expect((await b.local.getCapture(kept.id))?.user.tags).toContain("here");
    });

    it("a library that takes no new pictures (full, or read-only) still syncs everything else, both ways", async () => {
      const inner = new MemoryObjectStore();
      let refusing = false;
      let fileTries = 0;
      // A server that stopped taking more: new pictures are refused, the list of pictures is still taken.
      const remote: ObjectStore = {
        id: inner.id,
        get: (k) => inner.get(k),
        head: (k) => inner.head(k),
        list: (p) => inner.list(p),
        delete: (k) => inner.delete(k),
        put: (k, body, o) => {
          if (refusing && k.includes("/files/")) {
            fileTries++;
            throw new UploadRefusedError("read-only", "This library is read-only.");
          }
          return inner.put(k, body, o);
        },
      };
      const a = device("a");
      const b = device("b");
      const kept = await a.save(1);
      const unkeptLater = await a.save(2);
      await a.sync(remote);
      await b.sync(remote);

      refusing = true;
      const fresh: Capture[] = [];
      for (let i = 3; i <= 8; i++) fresh.push(await a.save(i));
      const n3 = fresh[0]!;
      await a.edit(kept.id, (c, now) => addTags(c, ["still syncs"], now));
      await a.del(unkeptLater.id);
      const onB = await b.save(9);
      await b.edit(kept.id, (c, now) => withFavourite(c, true, now));
      await b.sync(remote);

      fileTries = 0;
      const round = await a.sync(remote);
      // The uploads already under way hear "no"; the rest are not even tried. Nothing is reported as a fault.
      expect(round).toMatchObject({ refusedUploads: 6, refusedBecause: "read-only", errors: [], uploadedFiles: 0 });
      expect(fileTries).toBeLessThanOrEqual(4);
      expect(round.manifestRefused).toBeUndefined();
      // The tag and the delete went up; b's favourite came down; the new pictures stay here, untouched.
      expect(round.deletedRemotely).toBe(1);
      expect((await a.local.getCapture(kept.id))?.user.favourite).toBe(true);
      expect(await ids(a.local)).toEqual([kept.id, ...fresh.map((c) => c.id)].sort());
      expect(await a.local.getFile(n3.contentHash)).toBeDefined();
      const there = (await readManifest(remote, PREFIX)).manifest;
      expect([...there.captures.keys()]).toEqual([kept.id]);
      expect(there.captures.get(kept.id)?.user.tags).toContain("still syncs");
      expect(onB.id).not.toBe(kept.id);

      await b.sync(remote);
      expect(await ids(b.local)).toEqual([kept.id, onB.id].sort());
      expect((await b.local.getCapture(kept.id))?.user.tags).toContain("still syncs");

      // Nothing is forgotten: once pictures are taken again, everything held back goes up by itself.
      refusing = false;
      const after = await a.sync(remote);
      expect(after).toMatchObject({ refusedUploads: 0, uploadedFiles: 6, errors: [] });
      await b.sync(remote);
      const bAfter = await b.sync(remote);
      expect(bAfter.errors).toEqual([]);
      await a.sync(remote);
      expect(await ids(a.local)).toEqual(await ids(b.local));
      expect((await ids(a.local)).length).toBe(8);
    });

    it("is a no-op when nothing changed: no manifest write, no file traffic", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      await a.save(1);
      await a.sync(remote);
      remote.calls.length = 0;
      const again = await a.sync(remote);
      expect(again).toMatchObject({ pushed: 0, pulled: 0, uploadedFiles: 0, downloadedFiles: 0 });
      expect(remote.calls.filter((c) => c.startsWith("PUT"))).toEqual([]);
    });

    it("skips an unchanged library with one HEAD: no manifest download, no file listing", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      await a.save(1);
      await a.sync(remote);
      remote.calls.length = 0;
      const again = await a.sync(remote);
      expect(again.unchanged).toBe(true);
      expect(remote.calls).toEqual([`HEAD ${manifestKey(PREFIX)}`]);
    });

    it("does a full pass after a change on either side, and once a day regardless", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      expect((await b.sync(remote)).unchanged).toBe(true);

      await a.edit(c.id, (x, now) => addTags(x, ["smug"], now));
      expect((await a.sync(remote)).unchanged).toBe(false);
      const pulled = await b.sync(remote);
      expect(pulled).toMatchObject({ unchanged: false, pulled: 1 });
      expect((await b.local.getCapture(c.id))?.user.tags).toEqual(["smug"]);
      expect((await b.sync(remote)).unchanged).toBe(true);

      b.tick(DAY + MIN);
      expect((await b.sync(remote)).unchanged).toBe(false);
      expect((await b.sync(remote)).unchanged).toBe(true);
    });

    it("never skips after a sync that left work undone", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c = await a.save(1);
      await a.sync(remote);
      const key = fileKey(PREFIX, c.contentHash);
      const file = remote.objects.get(key)!;
      remote.objects.delete(key);
      const b = device("b");
      expect((await b.sync(remote)).errors).toHaveLength(1);
      remote.objects.set(key, file);
      expect(await b.sync(remote)).toMatchObject({ unchanged: false, pulled: 1 });
    });

    it("moves link-only items as records, with no file traffic and no errors", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const { capture } = await saveDraft(
        {
          file: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 42])]),
          source: { site: "reddit", permalink: "https://reddit.com/r/x/42", originalMediaUrl: "https://i.redd.it/42.png", nsfw: false },
          context: { replies: [] },
        },
        a.local,
        { now: a.now, store: "link" },
      );
      const up = await a.sync(remote);
      expect(up).toMatchObject({ pushed: 1, uploadedFiles: 0, errors: [] });
      const down = await b.sync(remote);
      expect(down).toMatchObject({ pulled: 1, downloadedFiles: 0, errors: [] });
      expect((await b.local.getCapture(capture.id))?.media.stored).toBe("link");
      expect((await b.sync(remote)).unchanged).toBe(true);
    });

    it("merges edits from two browsers field by field", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.edit(c.id, (x, now) => addTags(x, ["smug", "old"], now));
      await a.sync(remote);
      b.set(a.now().getTime());
      await b.sync(remote);

      // a: adds a tag, removes "old", writes notes. b (later): favourites, writes other notes, adds a tag.
      await a.edit(c.id, (x, now) => removeTag(addTags(x, ["agree"], now), "old", now));
      await a.edit(c.id, (x, now) => withNotes(x, "from a", now));
      b.set(a.now().getTime() + MIN);
      await b.edit(c.id, (x, now) => withFavourite(addTags(x, ["nod"], now), true, now));
      await b.edit(c.id, (x, now) => withNotes(x, "from b", now));

      await a.sync(remote);
      const report = await b.sync(remote);
      expect(report.merged).toBe(1);
      await a.sync(remote);

      for (const d of [a, b]) {
        const merged = await d.local.getCapture(c.id);
        expect(merged?.user.tags.sort()).toEqual(["agree", "nod", "smug"]);
        expect(merged?.user.favourite).toBe(true);
        expect(merged?.user.notes).toBe("from b\n\nfrom a"); // both changed it: b's later text first, a's kept below
      }
    });

    it("adds up uses made in each browser", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.edit(c.id, (x, now) => withUse(x, now));
      await a.sync(remote);
      await b.sync(remote);
      await a.edit(c.id, (x, now) => withUse(withUse(x, now), now));
      await b.edit(c.id, (x, now) => withUse(x, now));
      await a.sync(remote);
      await b.sync(remote);
      expect((await b.local.getCapture(c.id))?.usage.count).toBe(4);
    });

    it("propagates deletes with tombstones and removes the file", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const keep = await a.save(1);
      const gone = await a.save(2);
      await a.sync(remote);
      await b.sync(remote);

      await a.del(gone.id);
      const r1 = await a.sync(remote);
      expect(r1.deletedRemotely).toBe(1);
      const { manifest } = await readManifest(remote, PREFIX);
      expect(manifest.captures.has(gone.id)).toBe(false);
      expect(manifest.tombstones.has(gone.id)).toBe(true);

      const r2 = await b.sync(remote);
      expect(r2.deletedLocally).toBe(1);
      expect(await ids(b.local)).toEqual([keep.id]);
      expect(await b.local.getFile(gone.contentHash)).toBeUndefined();
    });

    it("keeps an item edited in one browser after it was deleted in another", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);

      await a.del(c.id);
      await a.sync(remote);
      b.set(a.now().getTime() + MIN);
      await b.edit(c.id, (x, now) => addTags(x, ["still wanted"], now));
      await b.sync(remote);
      await a.sync(remote);

      expect((await a.local.getCapture(c.id))?.user.tags).toEqual(["still wanted"]);
      expect(await a.local.getFile(c.contentHash)).toBeDefined();
      expect((await readManifest(remote, PREFIX)).manifest.tombstones.has(c.id)).toBe(false);
    });

    it("brings back an item deleted here if another browser edited it meanwhile", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      await b.edit(c.id, (x, now) => addTags(x, ["edited"], now));
      await b.sync(remote);
      await a.del(c.id);
      const report = await a.sync(remote);
      expect(report.deletedRemotely).toBe(0);
      expect((await a.local.getCapture(c.id))?.user.tags).toEqual(["edited"]);
    });

    it("a delete here is not undone by what a machine changed elsewhere meanwhile (AI tags, uses)", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const tagged = await a.save(1);
      const used = await a.save(2);
      await a.sync(remote);
      await b.sync(remote);
      // b's AI tags one and b sends the other, then syncs; a deletes both before it hears of it.
      await b.edit(tagged.id, (x, now) => ({ ...x, ai: { intents: ["smug"], tags: ["cat"], provider: "test", model: "m", promptVersion: "1", enrichedAt: now.toISOString() }, updatedAt: now.toISOString() }) as Capture);
      await b.edit(used.id, (x, now) => withUse(x, now));
      await b.sync(remote);
      await a.del(tagged.id);
      await a.del(used.id);
      const report = await a.sync(remote);
      expect(report.deletedRemotely).toBe(2);
      expect(report.pulled).toBe(0);
      expect(await ids(a.local)).toEqual([]);
      const after = await b.sync(remote);
      expect(after.deletedLocally).toBe(2);
      expect(await ids(b.local)).toEqual([]);
    });

    it("two devices race: a tag elsewhere brings a removed picture back, a copy elsewhere does not", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const one = await a.save(1);
      const two = await a.save(2);
      const three = await a.save(3);
      await a.sync(remote);
      await b.sync(remote);
      for (const c of [one, two, three]) await a.del(c.id);
      // The library's own write path, as the app uses it (stamps the field clock).
      b.tick();
      await updateCapture(b.local, one.id, (x) => addTags(x, ["keep me"], b.now()));
      await updateCapture(b.local, two.id, (x) => withUse(x, b.now(), { site: "reddit" }));
      const rb = await b.sync(remote);
      expect(rb.pushed).toBe(2);
      a.tick();
      const ra = await a.sync(remote);
      expect(ra.pulled).toBe(1);
      expect(ra.deletedRemotely).toBe(2);
      expect(await ids(a.local)).toEqual([one.id]);
      await b.sync(remote);
      expect(await ids(b.local)).toEqual([one.id]);
    });

    // Every way of using a picture writes the same thing: one more use. None of them is a reason to keep it.
    it.each([
      ["copied", undefined],
      ["downloaded", undefined],
      ["dragged out", undefined],
      ["sent in a reply", { site: "reddit", replyTo: "what a day" }],
      ["sent in a chat", { site: "whatsapp" }],
    ] as const)("a picture removed on one device stays removed when the other %s it", async (_action, where) => {
      for (const usedFirst of [true, false]) {
        const remote = new MemoryObjectStore();
        const a = device("a");
        const b = device("b");
        const c = await a.save(1);
        await a.sync(remote);
        await b.sync(remote);
        await a.del(c.id);
        b.tick();
        const use = () => updateCapture(b.local, c.id, (x) => withUse(x, b.now(), where));
        if (usedFirst) {
          // The use reaches the store before the removal does.
          await use();
          await b.sync(remote);
          a.tick(2 * MIN);
          expect((await a.sync(remote)).deletedRemotely).toBe(1);
        } else {
          // The removal reaches the store first; the use happens after it.
          a.tick();
          await a.sync(remote);
          b.tick(5 * MIN);
          await use();
        }
        b.tick(10 * MIN);
        expect((await b.sync(remote)).deletedLocally).toBe(1);
        a.tick(20 * MIN);
        await a.sync(remote);
        expect(await ids(a.local)).toEqual([]);
        expect(await ids(b.local)).toEqual([]);
        expect((await readManifest(remote, PREFIX)).manifest.captures.size).toBe(0);
      }
    });

    it("a device with nothing to compare against: a copy after the removal loses, a tag after it wins", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const copied = await a.save(1);
      const tagged = await a.save(2);
      const old = await a.save(3);
      // Tagged long before the removal: no reason to keep it now.
      a.tick();
      await updateCapture(a.local, old.id, (x) => addTags(x, ["from before"], a.now()));
      await a.sync(remote);
      await b.sync(remote);
      for (const c of [copied, tagged, old]) await a.del(c.id);
      a.tick();
      await a.sync(remote);
      b.set(a.now().getTime() + 5 * MIN);
      await updateCapture(b.local, copied.id, (x) => withUse(x, b.now()));
      await updateCapture(b.local, old.id, (x) => withUse(x, b.now()));
      await updateCapture(b.local, tagged.id, (x) => addTags(x, ["keep me"], b.now()));
      // B lost what it last agreed on (connected again, or its first sync with this store).
      b.tick();
      const report = await b.sync(remote, { base: new MemorySyncBaseStore() });
      expect(report.deletedLocally).toBe(2);
      expect(await ids(b.local)).toEqual([tagged.id]);
      a.set(b.now().getTime() + MIN);
      await a.sync(remote);
      expect(await ids(a.local)).toEqual([tagged.id]);
    });

    it("a picture kept again after it was removed stays, on the device that removed it and on another", async () => {
      for (const againOn of ["a", "b"] as const) {
        const remote = new MemoryObjectStore();
        const a = device("a");
        const b = device("b");
        const c = await a.save(1);
        await a.sync(remote);
        await b.sync(remote);
        await a.del(c.id);
        a.tick();
        await a.sync(remote);
        b.tick(2 * MIN);
        expect((await b.sync(remote)).deletedLocally).toBe(1);
        // Twenty minutes later someone keeps the very same picture again.
        const d = againOn === "a" ? a : b;
        const other = againOn === "a" ? b : a;
        d.tick(20 * MIN);
        const again = await d.save(1);
        expect(again.id).toBe(c.id);
        d.tick();
        const report = await d.sync(remote);
        expect(report.deletedLocally).toBe(0);
        expect(report.pushed).toBe(1);
        expect(await ids(d.local)).toEqual([c.id]);
        other.set(d.now().getTime() + MIN);
        expect((await other.sync(remote)).pulled).toBe(1);
        expect(await ids(other.local)).toEqual([c.id]);
        // And it stays through the syncs after.
        d.tick();
        await d.sync(remote);
        expect(await ids(d.local)).toEqual([c.id]);
        expect((await readManifest(remote, PREFIX)).manifest.tombstones.size).toBe(0);
        // Removing it again still removes it everywhere.
        await other.del(c.id);
        other.tick();
        await other.sync(remote);
        d.set(other.now().getTime() + MIN);
        expect((await d.sync(remote)).deletedLocally).toBe(1);
      }
    });

    it("a record put back with its old dates (a copy from a shared shelf, a restored backup) stays on a device that took the removal in", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c = await a.save(1);
      const file = await a.local.getFile(c.contentHash);
      await a.sync(remote);
      await a.del(c.id);
      a.tick();
      await a.sync(remote);
      a.tick(20 * MIN);
      await a.local.putFile(c.contentHash, file!);
      await a.local.putCapture(c);
      const report = await a.sync(remote);
      expect(report.deletedLocally).toBe(0);
      expect(await ids(a.local)).toEqual([c.id]);
      expect((await readManifest(remote, PREFIX)).manifest.captures.has(c.id)).toBe(true);
    });

    it("a device that was away keeps what it kept after the removal, and loses what it kept before", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const early = await b.save(1);
      const one = await a.save(1);
      const two = await a.save(2);
      expect(one.id).toBe(early.id);
      await a.sync(remote);
      await a.del(one.id);
      await a.del(two.id);
      a.tick();
      await a.sync(remote);
      // B never synced: its copy of the first is from before the removal, its copy of the second from after.
      b.set(a.now().getTime() + 30 * MIN);
      const late = await b.save(2);
      b.tick();
      await b.sync(remote);
      expect(await ids(b.local)).toEqual([late.id]);
    });

    it("an older build next to a newer one: leaves the newer records alone, and merges properly once updated", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const kept = await a.save(1);
      const gone = await a.save(2);
      await a.sync(remote);
      await b.sync(remote);
      // Another device updates first and rewrites the library in its newer shape.
      const rewrite = async (change: (raw: { captures: Record<string, unknown>[]; tombstones?: unknown }) => void) => {
        const raw = JSON.parse(await (await remote.get(manifestKey(PREFIX)))!.body.text());
        change(raw);
        await remote.put(manifestKey(PREFIX), JSON.stringify(raw));
      };
      await rewrite((raw) => {
        raw.captures = raw.captures.map((c) => ({ ...c, schemaVersion: CAPTURE_SCHEMA_VERSION + 1, shiny: true }));
      });
      // This build is the older one now. It keeps using its own copies.
      b.tick();
      await updateCapture(b.local, kept.id, (x) => withUse(x, b.now()));
      await updateCapture(b.local, gone.id, (x) => withUse(x, b.now()));
      b.tick();
      const meanwhile = await b.sync(remote);
      expect(meanwhile.unreadableRemote).toHaveLength(2);
      expect(meanwhile).toMatchObject({ pushed: 0, pulled: 0, deletedLocally: 0, deletedRemotely: 0 });
      expect(await ids(b.local)).toEqual([kept.id, gone.id].sort());
      const untouched = JSON.parse(await (await remote.get(manifestKey(PREFIX)))!.body.text());
      expect(untouched.captures.every((c: { shiny?: boolean; schemaVersion: number }) => c.shiny && c.schemaVersion === CAPTURE_SCHEMA_VERSION + 1)).toBe(true);
      // Then this browser is updated too (the records become readable). Meanwhile the
      // newer device tagged one picture and removed the other.
      await rewrite((raw) => {
        raw.captures = raw.captures
          .filter((c) => c.id !== gone.id)
          .map((c) => ({ ...c, schemaVersion: CAPTURE_SCHEMA_VERSION, shiny: undefined, user: { tags: ["from the newer one"], favourite: false } }));
        (raw.tombstones as Record<string, string>)[gone.id] = b.now().toISOString();
      });
      b.tick();
      const updated = await b.sync(remote);
      expect(updated.deletedLocally).toBe(1);
      const merged = await b.local.getCapture(kept.id);
      expect(merged?.user.tags).toEqual(["from the newer one"]);
      expect(merged?.usage.count).toBe(1);
      expect(await ids(b.local)).toEqual([kept.id]);
    });

    it("a copy made while the sync that removes the picture runs does not bring it back", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      await a.del(c.id);
      a.tick();
      await a.sync(remote);
      // B's sync has read its library; the person copies the picture right then.
      b.tick(5 * MIN);
      let raced = false;
      const racing = new Proxy(b.local, {
        get(target, key) {
          const value = Reflect.get(target, key, target);
          if (key !== "listUnreadable") return typeof value === "function" ? value.bind(target) : value;
          return async () => {
            if (!raced) {
              raced = true;
              await updateCapture(b.local, c.id, (x) => withUse(x, b.now()));
            }
            return target.listUnreadable();
          };
        },
      });
      const during = await b.sync(remote, { local: racing });
      expect(during.deletedLocally).toBe(0);
      b.tick();
      const after = await b.sync(remote);
      expect(after.deletedLocally).toBe(1);
      expect(after.pushed).toBe(0);
      a.tick();
      await a.sync(remote);
      expect(await ids(a.local)).toEqual([]);
      expect(await ids(b.local)).toEqual([]);
    });

    it("a delete elsewhere is not undone by what a machine changed here meanwhile", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      await a.del(c.id);
      await a.sync(remote);
      await b.edit(c.id, (x, now) => withUse(x, now));
      const report = await b.sync(remote);
      expect(report.deletedLocally).toBe(1);
      expect(await ids(b.local)).toEqual([]);
      expect((await readManifest(remote, PREFIX)).manifest.captures.has(c.id)).toBe(false);
    });

    it("a delete made while a sync runs goes out with the next sync, even when that sync merged the record", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      await b.edit(c.id, (x, now) => addTags(x, ["remote"], now));
      await b.sync(remote);

      // a removes the picture after the sync has read the local library but before it writes here.
      let deleted = false;
      const sneaky: ObjectStore = {
        ...remote,
        id: remote.id,
        get: async (k) => {
          if (k !== manifestKey(PREFIX) && !deleted) {
            deleted = true;
            await a.local.deleteCapture(c.id);
          }
          return remote.get(k);
        },
        head: (k) => remote.head(k),
        put: (k, body, o) => remote.put(k, body, o),
        delete: (k) => remote.delete(k),
        list: (p) => remote.list(p),
      };
      await a.local.deleteFile(c.contentHash);
      await a.sync(sneaky);
      expect(await ids(a.local)).toEqual([]);
      const next = await a.sync(remote);
      expect(next.deletedRemotely).toBe(1);
      expect(next.pulled).toBe(0);
      expect(await ids(a.local)).toEqual([]);
    });

    it("infers no deletes against a different remote library", async () => {
      const one = new MemoryObjectStore();
      const a = device("a");
      await a.save(1);
      await a.sync(one);

      // A wiped or different bucket: everything local is uploaded, nothing is deleted.
      const other = new MemoryObjectStore();
      const report = await a.sync(other);
      expect(report).toMatchObject({ pushed: 1, deletedLocally: 0, deletedRemotely: 0, createdRemote: true });
      expect(await ids(a.local)).toHaveLength(1);
    });

    it("retries when another browser writes the manifest mid-sync", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      await a.save(1);
      await a.sync(remote);
      await b.save(2);

      // Between b reading the manifest and writing it, a writes a new version.
      let raced = false;
      const racing: ObjectStore = {
        id: remote.id,
        get: (k) => remote.get(k),
        head: (k) => remote.head(k),
        delete: (k) => remote.delete(k),
        list: (p) => remote.list(p),
        put: async (k, body, o) => {
          if (k === manifestKey(PREFIX) && !raced) {
            raced = true;
            await a.save(3);
            await a.sync(remote);
          }
          return remote.put(k, body, o);
        },
      };
      const report = await b.sync(racing);
      expect(report.attempts).toBe(2);
      const { manifest } = await readManifest(remote, PREFIX);
      expect(manifest.captures.size).toBe(3);
    });

    it("does not overwrite an edit made in the library while the sync ran", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);
      await b.edit(c.id, (x, now) => addTags(x, ["remote"], now));
      await b.sync(remote);

      // a edits the record after the sync has read the local library but before it writes.
      let edited = false;
      const sneaky: ObjectStore = {
        ...remote,
        id: remote.id,
        get: async (k) => {
          if (k !== manifestKey(PREFIX) && !edited) {
            edited = true;
            await a.edit(c.id, (x, now) => addTags(x, ["typed meanwhile"], now));
          }
          return remote.get(k);
        },
        head: (k) => remote.head(k),
        put: (k, body, o) => remote.put(k, body, o),
        delete: (k) => remote.delete(k),
        list: (p) => remote.list(p),
      };
      // Force a file download so the hook above runs mid-sync.
      await a.local.deleteFile(c.contentHash);
      await a.sync(sneaky);
      expect((await a.local.getCapture(c.id))?.user.tags).toEqual(["typed meanwhile"]);
      await a.local.putFile(c.contentHash, (await b.local.getFile(c.contentHash))!);
      await a.sync(remote);
      expect((await a.local.getCapture(c.id))?.user.tags.sort()).toEqual(["remote", "typed meanwhile"]);
    });

    it("never deletes a local record this version cannot read", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c = await a.save(1);
      await a.sync(remote);
      // The row turns unreadable here (a newer install wrote it, or it got damaged).
      await a.local.putRawForTest({ ...c, schemaVersion: 99 });
      a.tick();
      const report = await a.sync(remote);
      expect(report.unreadableLocal).toBe(1);
      expect(report.deletedRemotely).toBe(0);
      const { manifest } = await readManifest(remote, PREFIX);
      expect(manifest.captures.has(c.id)).toBe(true);
      expect(manifest.tombstones.has(c.id)).toBe(false);
      expect(await remote.get(fileKey(PREFIX, c.contentHash))).toBeDefined();
    });

    it("leaves records it cannot read alone", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      await a.save(1);
      await a.sync(remote);
      const raw = JSON.parse(await (await remote.get(manifestKey(PREFIX)))!.body.text());
      raw.captures.push({ schemaVersion: 2, id: "f".repeat(64), somethingNew: true });
      await remote.put(manifestKey(PREFIX), JSON.stringify(raw));

      const b = device("b");
      const report = await b.sync(remote);
      expect(report.unreadableRemote).toHaveLength(1);
      await b.save(2);
      await b.sync(remote);
      const after = JSON.parse(await (await remote.get(manifestKey(PREFIX)))!.body.text());
      expect(after.captures.find((c: { id: string }) => c.id === "f".repeat(64))).toEqual({
        schemaVersion: 2,
        id: "f".repeat(64),
        somethingNew: true,
      });
    });

    it("keeps the file of a record it cannot read when its picture was swapped for a better original", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      remote.now = a.now;
      await a.save(1);
      await a.sync(remote);
      // A newer build's record: its id is its first hash, its file is under the newer one.
      const swapped = "e".repeat(64);
      await remote.put(fileKey(PREFIX, swapped), new Blob([new Uint8Array([1, 2, 3])]));
      const raw = JSON.parse(await (await remote.get(manifestKey(PREFIX)))!.body.text());
      raw.captures.push({ schemaVersion: 99, id: "f".repeat(64), contentHash: swapped });
      await remote.put(manifestKey(PREFIX), JSON.stringify(raw));

      const b = device("b");
      b.tick(8 * DAY);
      const report = await b.sync(remote);
      expect(report.unreadableRemote).toHaveLength(1);
      expect(report.removedRemoteFiles).toBe(0);
      expect(remote.objects.has(fileKey(PREFIX, swapped))).toBe(true);
    });

    it("cleans up orphaned remote files only after the grace period", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c = await a.save(1);
      remote.now = a.now;
      await a.sync(remote);
      await a.del(c.id);
      await a.sync(remote);
      expect(remote.objects.has(fileKey(PREFIX, c.contentHash))).toBe(true);
      a.tick(8 * DAY);
      const report = await a.sync(remote);
      expect(report.removedRemoteFiles).toBe(1);
      expect(remote.objects.has(fileKey(PREFIX, c.contentHash))).toBe(false);
    });

    it("drops tombstones after their TTL", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c = await a.save(1);
      await a.sync(remote);
      await a.del(c.id);
      await a.sync(remote);
      a.tick(91 * DAY);
      await a.save(2);
      await a.sync(remote);
      expect((await readManifest(remote, PREFIX)).manifest.tombstones.size).toBe(0);
    });

    it("retries a record whose file is missing remotely instead of treating it as deleted", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const c = await a.save(1);
      await a.sync(remote);
      const file = remote.objects.get(fileKey(PREFIX, c.contentHash))!;
      remote.objects.delete(fileKey(PREFIX, c.contentHash));

      const b = device("b");
      const r1 = await b.sync(remote);
      expect(r1.errors[0]).toContain("file missing remotely");
      expect(await ids(b.local)).toEqual([]);

      remote.objects.set(fileKey(PREFIX, c.contentHash), file);
      const r2 = await b.sync(remote);
      expect(r2).toMatchObject({ pulled: 1, deletedRemotely: 0, errors: [] });
    });

    it("works end to end through the S3 client", async () => {
      const s3 = fakeS3();
      const store = new S3ObjectStore(
        {
          endpoint: "http://127.0.0.1:9000",
          region: "us-east-1",
          bucket: "bkt",
          pathStyle: true,
          credentials: { accessKeyId: "k", secretAccessKey: "s" },
        },
        { fetch: s3.fetchFn },
      );
      const a = device("a");
      const b = device("b");
      const c = await a.save(1);
      await a.sync(store);
      await b.sync(store);
      expect(await ids(b.local)).toEqual([c.id]);
      expect([...s3.objects.keys()].sort()).toEqual([fileKey(PREFIX, c.contentHash), manifestKey(PREFIX)].sort());
      expect((await b.sync(store)).unchanged).toBe(true);
    });
  });

  describePerStore("mergeCapture", () => {
    it("falls back to the two-way rules without a base", async () => {
      const a = device("a");
      const c = await a.save(1);
      const l = addTags(c, ["x"], new Date(T0 + MIN));
      const r = addTags(c, ["y"], new Date(T0 + 2 * MIN));
      expect(mergeCapture(undefined, l, r).user.tags.sort()).toEqual(["x", "y"]);
    });

    it("never drops a field: every key of the schema survives both merges", async () => {
      // Guards the explicit field lists in mergeCapture and mergeCaptures: a
      // field added to the schema but not to a merge would vanish on sync.
      const a = device("a");
      const c = await a.save(1);
      const full: Capture = {
        ...c,
        perceptualHash: "0123456789abcdef",
        sightings: [{ source: { ...c.source, permalink: "https://reddit.com/r/y/2" }, context: { replies: [] }, seenAt: c.createdAt }],
        user: { tags: ["t"], favourite: true, notes: "n" },
        ai: { intents: ["i"], tags: ["a"], description: "d", imageText: "x", meme: { name: "m", confidence: 0.5 }, provider: "p", model: "m", promptVersion: "v", enrichedAt: c.createdAt },
        usage: { count: 1, lastUsedAt: c.createdAt, recent: [{ at: c.createdAt, site: "reddit" }] },
        made: { fromId: "y", recipe: { startMs: 0, endMs: 1, fps: 10, width: 10, speed: 1, direction: "forward", plays: 0, colors: 2, dither: false, captions: [], stickers: [], format: "gif" }, madeAt: c.createdAt },
        edited: { fromIds: ["y"], names: [""], mode: "each", marks: [], action: "a", fields: {}, prompt: "p", provider: "gemini", model: "m", params: {}, editedAt: c.createdAt },
        clock: { notes: c.createdAt, favourite: c.createdAt },
      };
      const edited = { ...full, updatedAt: new Date(T0 + DAY).toISOString(), user: { ...full.user, tags: ["t", "u"] } };
      const keys = (x: object) => Object.keys(x).sort();
      // Both sides changed something: the merge builds the record field by field.
      for (const merged of [mergeCapture(full, edited, { ...full, usage: { ...full.usage, count: 2 } }), mergeCapture(undefined, full, edited)]) {
        expect(keys(merged)).toEqual(keys(full));
        expect(keys(merged.user)).toEqual(keys(full.user));
        expect(keys(merged.usage)).toEqual(keys(full.usage));
        expect(keys(Capture.parse(merged))).toEqual(keys(Capture.shape).filter((k) => k in full));
      }
    });

    it("mergeSet keeps removals from either side", () => {
      expect(mergeSet(["a", "b", "c"], ["a", "c", "d"], ["a", "b", "e"])).toEqual(["a", "d", "e"]);
    });
  });

  describePerStore("RemoteStorageProvider", () => {
    it("implements StorageProvider on the sync layout", async () => {
      const store = new MemoryObjectStore();
      const remote = new RemoteStorageProvider(store, PREFIX);
      const a = device("a");
      const c = await a.save(1);
      await remote.putFile(c.contentHash, (await a.local.getFile(c.contentHash))!);
      await remote.putCapture(c);
      expect(await remote.getCapture(c.id)).toEqual(c);
      expect(await remote.listCaptures()).toHaveLength(1);
      expect(await remote.getFile(c.contentHash)).toBeDefined();
      await remote.deleteCapture(c.id);
      expect(await remote.listCaptures()).toEqual([]);
      expect((await readManifest(store, PREFIX)).manifest.tombstones.has(c.id)).toBe(true);

      // A browser that synced it before deletes it on its next sync.
      const b = device("b");
      await b.local.putCapture(c);
      await b.local.putFile(c.contentHash, (await a.local.getFile(c.contentHash))!);
      expect((await b.sync(store)).deletedLocally).toBe(1);
    });

    it("base store survives a round trip", async () => {
      const base = new MemorySyncBaseStore();
      await base.save({ libraryId: "l", remoteId: "r", syncedAt: "t", captures: new Map() });
      expect((await base.load())?.libraryId).toBe("l");
    });
  });

  describePerStore("a better original found on one browser", () => {
    it("reaches the other browser as the item's file, and the old file goes", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const first = await a.save(1);
      await a.sync(remote);
      await b.sync(remote);

      // Browser a swaps in the original; browser b edits tags meanwhile.
      a.tick();
      const original = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9])]);
      const swapped = await replaceOriginal(a.local, first, original, "https://i.redd.it/1-original.png", { now: a.now });
      expect(swapped.status).toBe("replaced");
      await b.edit(first.id, (c, now) => addTags(c, ["mine"], now));

      await a.sync(remote);
      const report = await b.sync(remote);
      expect(report.errors).toEqual([]);
      const onB = (await b.local.getCapture(first.id))!;
      expect(onB.contentHash).not.toBe(first.contentHash);
      expect(onB.source.originalMediaUrl).toBe("https://i.redd.it/1-original.png");
      expect(onB.user.tags).toContain("mine");
      expect(await b.local.getFile(onB.contentHash)).toBeDefined();
      expect(await b.local.getFile(first.contentHash)).toBeUndefined();

      // And back: browser a ends up with b's tags and still the original.
      await a.sync(remote);
      const onA = (await a.local.getCapture(first.id))!;
      expect(onA.contentHash).toBe(onB.contentHash);
      expect(onA.user.tags).toContain("mine");
    });

    it("wins a merge without a base too", () => {
      const base = { contentHash: "a".repeat(64) };
      const plain = Capture.parse({
        schemaVersion: CAPTURE_SCHEMA_VERSION,
        id: base.contentHash,
        contentHash: base.contentHash,
        createdAt: new Date(T0).toISOString(),
        updatedAt: new Date(T0 + 5 * MIN).toISOString(),
        media: { mimeType: "image/gif", byteSize: 10, animated: true, stored: "file" },
        source: { site: "reddit", permalink: "https://reddit.com/r/x/1", originalMediaUrl: "https://external-preview.redd.it/x.gif", nsfw: false },
        context: { replies: [] },
        user: {},
        usage: {},
      });
      const upgraded: Capture = {
        ...plain,
        contentHash: "b".repeat(64),
        updatedAt: new Date(T0 + MIN).toISOString(),
        media: { ...plain.media, byteSize: 99, originalFoundAt: new Date(T0 + MIN).toISOString() },
        source: { ...plain.source, originalMediaUrl: "https://i.giphy.com/x.gif" },
      };
      for (const merged of [mergeCapture(undefined, plain, upgraded), mergeCapture(undefined, upgraded, plain)]) {
        expect(merged.contentHash).toBe("b".repeat(64));
        expect(merged.media.byteSize).toBe(99);
        expect(merged.source.originalMediaUrl).toBe("https://i.giphy.com/x.gif");
      }
    });
  });

  describePerStore("mass deletes from another device", () => {
    async function twoWith(n: number) {
      const remote = new MemoryObjectStore();
      const a = device("a");
      const b = device("b");
      const saved: Capture[] = [];
      for (let i = 0; i < n; i++) saved.push(await a.save(i));
      await a.sync(remote);
      await b.sync(remote);
      return { remote, a, b, saved };
    }

    it("brings back a library erased here instead of deleting it everywhere", async () => {
      const { remote, a, b } = await twoWith(12);
      // Firefox erased a's library but its sync base survived: a new, empty store.
      const reborn = backend.make("a-again").local;
      const report = await syncLibrary({ local: reborn, remote, base: a.base, prefix: PREFIX, now: a.now });
      expect(report.refilled).toBe(12);
      expect(report.deletedRemotely).toBe(0);
      expect(report.pulled).toBe(12);
      expect(await ids(reborn)).toHaveLength(12);
      await b.sync(remote);
      expect(await ids(b.local)).toHaveLength(12);
    });

    it("still sends a person emptying the library to the other devices", async () => {
      const { remote, a, b, saved } = await twoWith(3);
      for (const c of saved) await a.del(c.id);
      const report = await a.sync(remote);
      expect(report.refilled).toBeUndefined();
      expect(report.deletedRemotely).toBe(3);
      await b.sync(remote);
      expect(await ids(b.local)).toHaveLength(0);
    });

    it("holds a wipe from elsewhere instead of applying it, sync after sync", async () => {
      const { remote, a, b, saved } = await twoWith(12);
      for (const c of saved) await a.del(c.id);
      await a.sync(remote);
      const first = await b.sync(remote);
      expect(first.heldDeletes).toHaveLength(12);
      expect(first.deletedLocally).toBe(0);
      expect(await ids(b.local)).toHaveLength(12);
      const again = await b.sync(remote);
      expect(again.heldDeletes).toHaveLength(12);
      expect(await ids(b.local)).toHaveLength(12);
    });

    it("puts a held wipe back everywhere when asked, or applies it into the trash", async () => {
      const { remote, a, b, saved } = await twoWith(12);
      for (const c of saved) await a.del(c.id);
      await a.sync(remote);
      const restored = await b.sync(remote, { massDelete: "restore" });
      expect(restored.heldDeletes).toEqual([]);
      await a.sync(remote);
      expect(await ids(a.local)).toHaveLength(12);

      for (const c of saved) await a.del(c.id);
      await a.sync(remote);
      const idb = new IDBFactory();
      const trash = new TrashStore({ indexedDB: idb, IDBKeyRange });
      const applied = await b.sync(remote, { massDelete: "apply", trash });
      expect(applied.deletedLocally).toBe(12);
      const kept = await trash.list();
      expect(kept).toHaveLength(12);
      expect(kept[0]!.file).toBeInstanceOf(Blob);
    });

    it("says which device deleted them: held, put back and trashed", async () => {
      const { remote, a, b, saved } = await twoWith(12);
      for (const c of saved) await a.del(c.id);
      await a.sync(remote, { deviceId: "dev-a" });
      const held = await b.sync(remote, { deviceId: "dev-b" });
      expect(held.heldBy).toBe("dev-a");
      const back = await b.sync(remote, { massDelete: "restore", deviceId: "dev-b" });
      expect(back.restored).toBe(12);
      await a.sync(remote, { deviceId: "dev-a" });
      expect(await ids(a.local)).toHaveLength(12);
      await a.del(saved[0]!.id);
      await a.sync(remote, { deviceId: "dev-a" });
      const trash = new TrashStore({ indexedDB: new IDBFactory(), IDBKeyRange });
      await b.sync(remote, { trash, deviceId: "dev-b" });
      expect((await trash.list())[0]).toMatchObject({ id: saved[0]!.id, by: "dev-a" });
    });

    it("a trash too full for the file keeps the record alone, and one too full for anything does not stop sync", async () => {
      const { remote, a, b, saved } = await twoWith(12);
      await a.del(saved[0]!.id);
      await a.del(saved[1]!.id);
      await a.sync(remote);
      const rows: Array<{ id: string; file?: Blob }> = [];
      const full = {
        put: async (row: { id: string; file?: Blob }) => {
          if (row.file || row.id === saved[1]!.id) throw new DOMException("quota", "QuotaExceededError");
          rows.push(row);
        },
      };
      const report = await b.sync(remote, { trash: full as never });
      expect(report.deletedLocally).toBe(2);
      expect(rows.map((r) => r.id)).toEqual([saved[0]!.id]);
      expect(await ids(b.local)).toHaveLength(10);
    });

    it("applies a few deletes as usual, and they go to the trash", async () => {
      const { remote, a, b, saved } = await twoWith(12);
      await a.del(saved[0]!.id);
      await a.sync(remote);
      const trash = new TrashStore({ indexedDB: new IDBFactory(), IDBKeyRange });
      const report = await b.sync(remote, { trash });
      expect(report).toMatchObject({ deletedLocally: 1, heldDeletes: [] });
      expect((await trash.list()).map((r) => r.id)).toEqual([saved[0]!.id]);
    });
  });

  describePerStore("an older manifest served again", () => {
    it("is refused and changes nothing; a manifest from an older version without seq still syncs", async () => {
      const remote = new MemoryObjectStore();
      const a = device("a");
      await a.save(1);
      await a.sync(remote);
      const old = await remote.get(manifestKey(PREFIX));
      const oldText = await old!.body.text();
      await a.save(2);
      await a.sync(remote);
      expect((await readManifest(remote, PREFIX)).manifest.seq).toBe(2);
      // The bucket holder puts the first manifest back.
      await remote.put(manifestKey(PREFIX), oldText);
      await expect(a.sync(remote)).rejects.toBeInstanceOf(RollbackError);
      expect(await ids(a.local)).toHaveLength(2);
      // An older version wrote it (no seq): accepted.
      const json = JSON.parse(oldText);
      delete json.seq;
      await remote.put(manifestKey(PREFIX), JSON.stringify(json));
      const report = await a.sync(remote);
      expect(report.errors).toEqual([]);
      await a.save(3);
      await a.sync(remote);
      expect((await readManifest(remote, PREFIX)).manifest.seq).toBeGreaterThan(2);
      await a.save(4);
      expect((await a.sync(remote)).errors).toEqual([]);
    });
  });


  describePerStore("a first sync of many files", () => {
    it("uploads a few files at a time, every one before the manifest", async () => {
      const d = device("many");
      const remote = new MemoryObjectStore();
      let inFlight = 0;
      let most = 0;
      let manifestAfter = -1;
      const slow = new Proxy(remote, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver);
          if (prop !== "put") return typeof value === "function" ? value.bind(target) : value;
          return async (key: string, ...rest: unknown[]) => {
            most = Math.max(most, ++inFlight);
            await new Promise((ok) => setTimeout(ok, 5));
            inFlight--;
            if (key.endsWith("manifest.json")) manifestAfter = [...target.objects.keys()].filter((k) => k.includes("/files/")).length;
            return (value as (...a: unknown[]) => unknown).call(target, key, ...rest);
          };
        },
      }) as MemoryObjectStore;
      for (let i = 0; i < 12; i++) await d.save(100 + i);
      const report = await syncLibrary({ local: d.local, remote: slow, base: d.base, prefix: PREFIX });
      expect(report.uploadedFiles).toBe(12);
      expect(most).toBeGreaterThan(1);
      expect(most).toBeLessThanOrEqual(4);
      expect(manifestAfter).toBe(12);
    });
  });
}
