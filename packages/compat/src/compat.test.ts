/**
 * Every library any version ever saved opens in this build, and loses
 * nothing. After release nobody can look at a stranger's library, so this is
 * the only place a broken migration can be caught before it reaches them.
 *
 * The libraries are in ../fixtures (see make-fixtures.ts). They are history:
 * when a stored shape changes, ADD fixtures with `pnpm --filter
 * @gonnakeepthis/compat fixtures`; never edit or delete one.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CAPTURE_SCHEMA_VERSION, type Capture, readCapture, readStoredCapture } from "@gonnakeepthis/core";
import { EXPORT_VERSION, importLibrary } from "@gonnakeepthis/library";
import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import {
  EncryptedObjectStore,
  MemoryObjectStore,
  MemorySyncBaseStore,
  SETTINGS_VERSION,
  SYNC_VERSION,
  manifestKey,
  parseSettingsDoc,
  readManifest,
  serializeSettingsDoc,
  syncLibrary,
  unlockVault,
} from "@gonnakeepthis/sync";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { FIXTURE_PASSPHRASE, FIXTURE_PREFIX, fixtureFile, loadStore } from "./format-fixtures";
import { lockEntries } from "./make-fixtures";
import { FIXTURES, LOCK } from "./paths";
import { CAPTURES, allVersions, fixtureNames, losses, open, raw, versionOf } from "./saved";
import { savedLibrarySuite } from "./saved-suite";
import { SAMPLES } from "./samples";

describe("the fixtures are history", () => {
  it("no saved library was changed or removed", () => {
    const locked = JSON.parse(readFileSync(LOCK, "utf8")) as Record<string, string>;
    const now = lockEntries();
    const changed = Object.entries(locked).filter(([path, hash]) => now[path] !== hash).map(([path]) => path);
    expect(changed, "A fixture is a library some version wrote; edit the code to read it, not the fixture. Add new ones with `pnpm --filter @gonnakeepthis/compat fixtures`.").toEqual([]);
    const unlocked = Object.keys(now).filter((path) => !(path in locked));
    expect(unlocked, "New fixtures go into the lock: run `pnpm --filter @gonnakeepthis/compat fixtures`.").toEqual([]);
  });

  it("every stored shape so far has its saved libraries", () => {
    const missing: string[] = [];
    for (let v = 1; v <= CAPTURE_SCHEMA_VERSION; v++) {
      for (const s of SAMPLES.filter((x) => x.since <= v)) {
        if (!existsSync(join(CAPTURES, `v${String(v).padStart(2, "0")}-${s.kind}.json`))) missing.push(`captures v${v} ${s.kind}`);
      }
    }
    for (const dir of [`export-v${EXPORT_VERSION}`, `sync-v${SYNC_VERSION}/plain`, `sync-v${SYNC_VERSION}/encrypted`, `settings-v${SETTINGS_VERSION}`]) {
      if (!existsSync(join(FIXTURES, dir))) missing.push(dir);
    }
    expect(missing, "A stored shape changed: run `pnpm --filter @gonnakeepthis/compat fixtures` (and add any new field to samples.ts first).").toEqual([]);
  });
});

describe("records from every schema version", () => {
  it.each(fixtureNames)("%s opens and loses nothing", (name) => {
    const capture = open(name);
    expect(capture.schemaVersion).toBe(CAPTURE_SCHEMA_VERSION);
    expect(losses(raw(name), capture)).toEqual([]);
    // Saved again and read again, it stays the same.
    const again = readCapture(JSON.parse(JSON.stringify(capture)));
    expect(again.ok && again.capture).toEqual(capture);
  });

  it("the newest version's records are in today's shape already", () => {
    for (const name of fixtureNames.filter((n) => versionOf(n) === CAPTURE_SCHEMA_VERSION)) {
      const outcome = readCapture(raw(name));
      expect(outcome.ok && outcome.migrated).toBe(false);
    }
  });
});

/** The library database as each of its versions laid it out, filled the way that version would have. */
async function oldDatabase(dexieVersion: 1 | 2 | 3 | 4, records: Record<string, unknown>[]) {
  const idb = new IDBFactory();
  const name = `compat-db-v${dexieVersion}`;
  await new Promise<void>((resolve, reject) => {
    // Dexie stores its version n as IndexedDB version n * 10.
    const req = idb.open(name, dexieVersion * 10);
    req.onupgradeneeded = () => {
      const db = req.result;
      const captures = db.createObjectStore("captures", { keyPath: "id" });
      for (const index of ["contentHash", "createdAt", "updatedAt"]) captures.createIndex(index, index);
      db.createObjectStore("files", { keyPath: "contentHash" });
      if (dexieVersion >= 2) {
        const jobs = db.createObjectStore("jobs", { keyPath: "id" });
        jobs.createIndex("status", "status");
        jobs.createIndex("notBefore", "notBefore");
      }
      if (dexieVersion >= 3) db.createObjectStore("thumbs", { keyPath: "contentHash" });
      // A table some later version might add: this build must open the database anyway.
      if (dexieVersion >= 4) db.createObjectStore("future", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(dexieVersion >= 3 ? ["captures", "files", "thumbs"] : ["captures", "files"], "readwrite");
      for (const r of records) {
        tx.objectStore("captures").put(r);
        const hash = r.contentHash as string;
        if ((r.media as { stored?: string }).stored !== "link") tx.objectStore("files").put({ contentHash: hash, file: fixtureFile(hash) });
        // Thumbnails were Blobs in the row until December 2026, bytes since.
        if (dexieVersion >= 3) tx.objectStore("thumbs").put({ contentHash: hash, thumb: new Blob([`thumb ${hash}`], { type: "image/webp" }) });
      }
      tx.oncomplete = () => (db.close(), resolve());
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  return new LocalStorageProvider({ name, indexedDB: idb, IDBKeyRange });
}

describe("a bulk read of today's rows", () => {
  it("gives what the full read gives, for every version's records once written back", () => {
    for (const name of fixtureNames) {
      const outcome = readCapture(raw(name));
      if (!outcome.ok) continue;
      const row = JSON.parse(JSON.stringify(outcome.capture)) as unknown;
      expect(readStoredCapture(row), name).toEqual({ ...readCapture(row), migrated: false });
    }
  });
});

describe("the library database", () => {
  it.each([1, 2, 3] as const)("as database version %i left it: every record and file opens", async (v) => {
    const records = allVersions();
    const local = await oldDatabase(v, records);
    const { captures, unreadable } = await local.readAll();
    expect(unreadable).toEqual([]);
    expect(captures.map((c) => c.id).sort()).toEqual(records.map((r) => r.id as string).sort());
    for (const r of records) {
      const c = captures.find((x) => x.id === r.id)!;
      expect(losses(r, c), r.id as string).toEqual([]);
      if (c.media.stored === "file") expect(await local.getFile(c.contentHash), r.id as string).toBeDefined();
    }
    if (v >= 3) {
      const hashes = records.map((r) => r.contentHash as string);
      const thumbs = await local.getThumbnails(hashes);
      for (const h of hashes) expect(await thumbs.get(h)?.text(), h).toBe(`thumb ${h}`);
    }
    // Writing works too, and writes today's shape.
    const first = captures[0]!;
    await local.updateCapture(first.id, (c) => ({ ...c, user: { ...c.user, tags: [...c.user.tags, "touched"] } }));
    expect((await local.getCapture(first.id))?.user.tags).toContain("touched");
  });
});

describe("an export zip", () => {
  it("made by version 1 of the format imports whole", async () => {
    const local = new LocalStorageProvider({ name: "compat-import", indexedDB: new IDBFactory(), IDBKeyRange });
    const result = await importLibrary(local, readFileSync(join(FIXTURES, "export-v1/library.zip")));
    expect(result.errors).toEqual([]);
    const captures = await local.listCaptures();
    const newest = fixtureNames.filter((n) => versionOf(n) === CAPTURE_SCHEMA_VERSION);
    expect(captures.map((c) => c.id).sort()).toEqual(newest.map((n) => raw(n).id as string).sort());
    for (const c of captures) if (c.media.stored === "file") expect(await local.getFile(c.contentHash)).toBeDefined();
  });

  it("a pack imports with its tag", async () => {
    const local = new LocalStorageProvider({ name: "compat-pack", indexedDB: new IDBFactory(), IDBKeyRange });
    const result = await importLibrary(local, readFileSync(join(FIXTURES, "export-v1/pack.zip")));
    expect(result.errors).toEqual([]);
    expect(result.pack?.name).toBe("Compat pack");
    const captures = await local.listCaptures();
    expect(captures).toHaveLength(2);
    for (const c of captures) expect(c.user.tags).toContain("pack: compat pack");
  });

  it("holding records of every schema version imports them all", async () => {
    const records = allVersions();
    const files: Record<string, Uint8Array> = {};
    for (const r of records) {
      if ((r.media as { stored?: string }).stored === "link") continue;
      const hash = r.contentHash as string;
      const ext = { "image/gif": "gif", "image/png": "png", "video/mp4": "mp4" }[(r.media as { mimeType: string }).mimeType]!;
      files[`files/${hash}.${ext}`] = new Uint8Array(await fixtureFile(hash).arrayBuffer());
    }
    files["library.json"] = strToU8(JSON.stringify({ format: "gonnakeepthis-library", version: 1, exportedAt: "2026-12-01T00:00:00.000Z", captures: records }));
    const local = new LocalStorageProvider({ name: "compat-import-all", indexedDB: new IDBFactory(), IDBKeyRange });
    const result = await importLibrary(local, zipSync(files));
    expect(result.errors).toEqual([]);
    expect(result.added).toBe(records.length);
    for (const r of records) {
      const kept = await local.getCapture(r.id as string);
      // who added it to a pack is a fact of that pack only: a file never brings it into a library
      expect(kept?.added, r.id as string).toBeUndefined();
      expect(losses(r, kept).filter((l) => !l.startsWith("added.")), r.id as string).toEqual([]);
    }
  });
});

describe("a synced bucket", () => {
  const newestIds = () => fixtureNames.filter((n) => versionOf(n) === CAPTURE_SCHEMA_VERSION).map((n) => raw(n).id as string).sort();

  it("written by format version 1 syncs into a new browser", async () => {
    const remote = loadStore(join(FIXTURES, `sync-v1/plain`));
    const local = new LocalStorageProvider({ name: "compat-sync", indexedDB: new IDBFactory(), IDBKeyRange });
    const report = await syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
    expect(report.unreadableRemote).toEqual([]);
    expect((await local.listCaptures()).map((c) => c.id).sort()).toEqual(newestIds());
  });

  it("end-to-end encrypted by format version 1 opens with its passphrase", async () => {
    const inner = loadStore(join(FIXTURES, `sync-v1/encrypted`));
    const key = await unlockVault(inner, FIXTURE_PREFIX, FIXTURE_PASSPHRASE, { manifestKey: manifestKey(FIXTURE_PREFIX) });
    const local = new LocalStorageProvider({ name: "compat-sync-e2e", indexedDB: new IDBFactory(), IDBKeyRange });
    await syncLibrary({ local, remote: new EncryptedObjectStore(inner, key), base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
    const captures = await local.listCaptures();
    expect(captures.map((c) => c.id).sort()).toEqual(newestIds());
    for (const c of captures) if (c.media.stored === "file") expect(await local.getFile(c.contentHash)).toBeDefined();
  });

  it("whose manifest older versions wrote (no seq, records of every version) loses nothing", async () => {
    const records = allVersions();
    const remote = new MemoryObjectStore();
    for (const r of records) {
      if ((r.media as { stored?: string }).stored !== "link") await remote.put(`${FIXTURE_PREFIX}files/${r.contentHash as string}`, fixtureFile(r.contentHash as string));
    }
    await remote.put(
      manifestKey(FIXTURE_PREFIX),
      JSON.stringify({ format: "gonnakeepthis-sync", version: 1, libraryId: "old", updatedAt: "2026-11-28T00:00:00.000Z", captures: records, tombstones: { gone: "2026-11-28T00:00:00.000Z" } }),
    );
    const local = new LocalStorageProvider({ name: "compat-sync-old", indexedDB: new IDBFactory(), IDBKeyRange });
    await syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
    for (const r of records) expect(losses(r, await local.getCapture(r.id as string)), r.id as string).toEqual([]);
    // What this build wrote back still holds everything, now in today's shape.
    const back = await readManifest(remote, FIXTURE_PREFIX);
    expect(back.invalid).toEqual([]);
    for (const r of records) expect(losses(r, back.manifest.captures.get(r.id as string)), r.id as string).toEqual([]);
    expect(back.manifest.tombstones.get("gone")).toBe("2026-11-28T00:00:00.000Z");
  });

  it("settings that follow you, as format version 1 wrote them", () => {
    const text = readFileSync(join(FIXTURES, "settings-v1/settings.json"), "utf8");
    const doc = parseSettingsDoc(text);
    expect([...doc.entries.keys()].sort()).toEqual(["ai.edit.prefer", "overlay.hidden.bluesky", "saving.store", "secret.ai.gemini", "shortcut.open-picker@firefox/mac"]);
    expect(doc.entries.get("saving.store")?.v).toBe("link");
    expect(doc.entries.get("secret.ai.gemini")?.gone).toBe(true);
    expect(parseSettingsDoc(serializeSettingsDoc(doc)).entries).toEqual(doc.entries);
  });
});

/**
 * Two browsers on one library, one updated and one not yet: the older build
 * meets what a newer one wrote. It must leave that alone, never drop it and
 * never write an older shape over it.
 */
describe("a newer library meets this build", () => {
  const future = () => ({ ...raw(fixtureNames.find((n) => versionOf(n) === CAPTURE_SCHEMA_VERSION && n.includes("reddit-gif"))!), id: "from-the-future", schemaVersion: CAPTURE_SCHEMA_VERSION + 1, somethingNew: { kept: true } });
  const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

  it("a newer record in the database is set aside, untouched, and cannot be overwritten", async () => {
    const record = future();
    const local = await oldDatabase(3, [record]);
    expect((await local.readAll()).unreadable).toEqual([expect.objectContaining({ id: "from-the-future", reason: "newer" })]);
    await expect(local.putCapture({ ...open(fixtureNames.at(-1)!), id: "from-the-future" })).rejects.toThrow(/newer version/);
    await expect(local.updateCapture("from-the-future", (c) => c)).rejects.toThrow();
  });

  it("a database a newer version laid out (higher version, a new table) still opens", async () => {
    const local = await oldDatabase(4, allVersions().slice(0, 3));
    expect((await local.readAll()).captures).toHaveLength(3);
  });

  it("a newer record in the bucket rides through a sync byte for byte", async () => {
    const record = future();
    const remote = loadStore(join(FIXTURES, "sync-v1/plain"));
    const loaded = JSON.parse(await (await remote.get(manifestKey(FIXTURE_PREFIX)))!.body.text()) as { captures: unknown[] };
    loaded.captures.push(record);
    await remote.put(manifestKey(FIXTURE_PREFIX), JSON.stringify(loaded));
    const local = new LocalStorageProvider({ name: "compat-future-sync", indexedDB: new IDBFactory(), IDBKeyRange });
    const report = await syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
    expect(report.unreadableRemote.join()).toMatch(/newer version/);
    // A local change forces a write; the newer record must survive it.
    const [some] = await local.listCaptures();
    await local.updateCapture(some!.id, (c) => ({ ...c, updatedAt: new Date().toISOString(), user: { ...c.user, tags: [...c.user.tags, "x"] } }));
    await syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
    const after = JSON.parse(await (await remote.get(manifestKey(FIXTURE_PREFIX)))!.body.text()) as { captures: Array<{ id: string }> };
    expect(sha(after.captures.find((c) => c.id === "from-the-future"))).toBe(sha(record));
  });

  it("a bucket in a newer sync format is refused, not overwritten", async () => {
    const remote = new MemoryObjectStore();
    const body = JSON.stringify({ format: "gonnakeepthis-sync", version: SYNC_VERSION + 1, libraryId: "x", updatedAt: "2027-01-01T00:00:00.000Z", records: {} });
    await remote.put(manifestKey(FIXTURE_PREFIX), body);
    const local = new LocalStorageProvider({ name: "compat-future-format", indexedDB: new IDBFactory(), IDBKeyRange });
    await expect(syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX })).rejects.toThrow(/refusing to overwrite/);
    expect(await (await remote.get(manifestKey(FIXTURE_PREFIX)))!.body.text()).toBe(body);
  });

  it("a newer record in an export is reported, and the rest imports", async () => {
    const record = future();
    const files: Record<string, Uint8Array> = {
      "library.json": strToU8(JSON.stringify({ format: "gonnakeepthis-library", version: 1, exportedAt: "2027-01-01T00:00:00.000Z", captures: [record, raw("v01-minimal.json")] })),
      [`files/${raw("v01-minimal.json").contentHash as string}.png`]: new Uint8Array(await fixtureFile(raw("v01-minimal.json").contentHash as string).arrayBuffer()),
    };
    const local = new LocalStorageProvider({ name: "compat-future-import", indexedDB: new IDBFactory(), IDBKeyRange });
    const result = await importLibrary(local, zipSync(files));
    expect(result.added).toBe(1);
    expect(result.errors.join()).toMatch(/newer version/);
  });

  it("a setting a newer version added is carried through, not dropped", () => {
    const doc = parseSettingsDoc(
      JSON.stringify({ format: "gonnakeepthis-settings", version: 1, entries: { "something.new": { v: { deep: [1, 2] }, at: "2027-01-01T00:00:00.000Z", by: "Firefox on Mac", extra: 1 } } }),
    );
    expect(serializeSettingsDoc(doc)).toContain("something.new");
  });
});

// The same saved libraries through the suite every store runs (saved-suite.ts).
let n = 0;
savedLibrarySuite("IndexedDB", async () => new LocalStorageProvider({ name: `saved-${n++}`, indexedDB: new IDBFactory(), IDBKeyRange }));
