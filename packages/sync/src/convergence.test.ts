import { CAPTURE_SCHEMA_VERSION, type Capture, mergeRecords } from "@gonnakeepthis/core";
import { addTags, removeTag, withFavourite, withNotes, withUse } from "@gonnakeepthis/library";
import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { convergenceSuite } from "./convergence-suite";
import { IndexedDbSyncBaseStore } from "./indexeddb";

convergenceSuite("many browsers converge", (i) => {
  const idb = new IDBFactory();
  return { local: new LocalStorageProvider({ name: `d${i}`, indexedDB: idb, IDBKeyRange }), base: new IndexedDbSyncBaseStore({ name: `d${i}-sync`, indexedDB: idb, IDBKeyRange }) };
});

describe("mergeRecords is a proper merge", () => {
  const base = (): Capture => ({
    schemaVersion: CAPTURE_SCHEMA_VERSION,
    id: "x",
    contentHash: "a".repeat(64),
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    media: { mimeType: "image/gif", byteSize: 10, animated: true, stored: "file" },
    source: { site: "reddit", permalink: "https://reddit.com/r/x/1", originalMediaUrl: "https://i.redd.it/1.gif", nsfw: false },
    context: { replies: [] },
    sightings: [],
    user: { tags: ["a"], favourite: false },
    usage: { count: 1, recent: [] },
  });
  const at = (m: number) => new Date(Date.parse("2026-12-01T10:00:00.000Z") + m * 60_000);
  const variants = (): Capture[] => {
    const b = base();
    return [
      b,
      withNotes(b, "left", at(1)),
      withFavourite(addTags(b, ["z"], at(2)), true, at(2)),
      withUse(withNotes(b, "right", at(3)), at(3)),
      removeTag(b, "a", at(4)),
    ].map((c) => (c === b ? c : { ...c, clock: { ...(c.user.notes !== b.user.notes ? { notes: c.updatedAt } : {}), ...(c.user.favourite ? { favourite: c.updatedAt } : {}) } }));
  };
  const norm = (c: Capture) => ({ ...c, user: { ...c.user, tags: [...c.user.tags].sort() } });

  it("is symmetric and idempotent, with or without a base", () => {
    const vs = variants();
    for (const b of [undefined, base()])
      for (const x of vs)
        for (const y of vs) {
          expect(norm(mergeRecords(b, x, y))).toEqual(norm(mergeRecords(b, y, x)));
          const m = mergeRecords(b, x, y);
          expect(norm(mergeRecords(b, m, m))).toEqual(norm(m));
        }
  });
});
