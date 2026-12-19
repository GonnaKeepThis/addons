import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CAPTURE_SCHEMA_VERSION } from "@gonnakeepthis/core";
import { importLibrary } from "@gonnakeepthis/library";
import { EncryptedObjectStore, MemorySyncBaseStore, manifestKey, syncLibrary, unlockVault } from "@gonnakeepthis/sync";
import { describe, expect, it } from "vitest";
import { FIXTURE_PASSPHRASE, FIXTURE_PREFIX, loadStore } from "./format-fixtures";
import type { ContractStore } from "./library-contract";
import { FIXTURES } from "./paths";
import { allVersions, fixtureNames, losses, open, raw, versionOf } from "./saved";

/**
 * What every version ever saved, opened by a store: records of every schema
 * version, an export zip, a synced bucket, a record from a newer build.
 * Whichever store keeps the library on a device runs this, wherever that
 * store lives. `store` gives a fresh, empty one each time.
 */
export function savedLibrarySuite(title: string, store: () => Promise<ContractStore>): void {
  describe(`saved libraries open in ${title}`, () => {
    const newestIds = () => fixtureNames.filter((n) => versionOf(n) === CAPTURE_SCHEMA_VERSION).map((n) => raw(n).id as string).sort();

    it("holds records of every schema version and loses nothing", async () => {
      const records = allVersions();
      const local = await store();
      for (const r of records) await local.putRawForTest(r);
      const { captures, unreadable } = await local.readAll();
      expect(unreadable).toEqual([]);
      expect(captures.map((c) => c.id).sort()).toEqual(records.map((r) => r.id as string).sort());
      for (const r of records) expect(losses(r, captures.find((c) => c.id === r.id)), r.id as string).toEqual([]);
      const first = captures[0]!;
      await local.updateCapture(first.id, (c) => ({ ...c, user: { ...c.user, tags: [...c.user.tags, "touched"] } }));
      expect((await local.getCapture(first.id))?.user.tags).toContain("touched");
    });

    it("imports an export zip of every schema version", async () => {
      const local = await store();
      const result = await importLibrary(local, readFileSync(join(FIXTURES, "export-v1/library.zip")));
      expect(result.errors).toEqual([]);
      expect((await local.listCaptures()).map((c) => c.id).sort()).toEqual(newestIds());
      for (const c of await local.listCaptures()) if (c.media.stored === "file") expect(await local.getFile(c.contentHash)).toBeDefined();
    });

    it("syncs a bucket format version 1 wrote, plain and end-to-end encrypted", async () => {
      const plain = await store();
      await syncLibrary({ local: plain, remote: loadStore(join(FIXTURES, "sync-v1/plain")), base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
      expect((await plain.listCaptures()).map((c) => c.id).sort()).toEqual(newestIds());
      const inner = loadStore(join(FIXTURES, "sync-v1/encrypted"));
      const key = await unlockVault(inner, FIXTURE_PREFIX, FIXTURE_PASSPHRASE, { manifestKey: manifestKey(FIXTURE_PREFIX) });
      const sealed = await store();
      await syncLibrary({ local: sealed, remote: new EncryptedObjectStore(inner, key), base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX });
      for (const c of await sealed.listCaptures()) if (c.media.stored === "file") expect(await sealed.getFile(c.contentHash)).toBeDefined();
    });

    it("sets a newer record aside, untouched, and cannot overwrite it", async () => {
      const local = await store();
      const record = { ...raw(fixtureNames.find((n) => versionOf(n) === CAPTURE_SCHEMA_VERSION && n.includes("reddit-gif"))!), id: "from-the-future", schemaVersion: CAPTURE_SCHEMA_VERSION + 1, somethingNew: { kept: true } };
      await local.putRawForTest(record);
      expect((await local.readAll()).unreadable).toEqual([expect.objectContaining({ id: "from-the-future", reason: "newer" })]);
      await expect(local.putCapture({ ...open(fixtureNames.at(-1)!), id: "from-the-future" })).rejects.toThrow(/newer version/);
    });
  });
}
