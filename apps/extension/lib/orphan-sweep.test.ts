import { afterEach, describe, expect, it } from "vitest";
import type { TrashRow } from "@gonnakeepthis/storage-local";
import { ORPHANS_KEY, sweepOrphans, type OrphanLibrary, type Quarantine } from "./orphan-sweep";
import { setPlatform } from "./platform";
import { memoryPlatform } from "./platform/memory";

function library(orphans: string[]): OrphanLibrary & { files: Set<string>; stored: Map<string, Blob>; missing: Set<string> } {
  const files = new Set(orphans);
  const stored = new Map(orphans.map((h) => [h, new Blob([h])]));
  const missing = new Set<string>();
  return {
    files,
    stored,
    missing,
    orphanFiles: async () => [...files],
    removeOrphans: async (hashes) => {
      hashes.forEach((h) => (files.delete(h), stored.delete(h)));
      return [...hashes];
    },
    filesMissing: async () => [...missing],
    getFile: async (h) => stored.get(h),
    putFile: async (h, f) => void (stored.set(h, f), missing.delete(h)),
  };
}

function quarantine(): Quarantine & { rows: Map<string, TrashRow> } {
  const rows = new Map<string, TrashRow>();
  return { rows, put: async (r) => void rows.set(r.id, r), get: async (id) => rows.get(id), remove: async (ids) => void ids.forEach((id) => rows.delete(id)), prune: async () => 0 };
}

describe("sweepOrphans", () => {
  afterEach(() => setPlatform(undefined));
  const HOUR = 60 * 60_000;

  it("removes only files found orphaned at a sweep an hour or more before", async () => {
    const p = memoryPlatform();
    setPlatform(p);
    const lib = library(["a", "b"]);
    const q = quarantine();
    // First sight: nothing goes (a keep may be under way).
    expect(await sweepOrphans(lib, 0, q)).toMatchObject({ taken: 0 });
    expect(lib.files.size).toBe(2);
    // Too soon to look again.
    lib.files.add("c");
    lib.stored.set("c", new Blob(["c"]));
    expect(await sweepOrphans(lib, HOUR / 2, q)).toMatchObject({ taken: 0 });
    // "b" got its record meanwhile; "c" is new: only "a" goes.
    lib.files.delete("b");
    expect(await sweepOrphans(lib, HOUR, q)).toMatchObject({ taken: 1 });
    expect([...lib.files]).toEqual(["c"]);
    expect((await p.storage.get(ORPHANS_KEY))[ORPHANS_KEY]).toEqual({ hashes: ["c"], at: HOUR });
    expect(await sweepOrphans(lib, 2 * HOUR, q)).toMatchObject({ taken: 1 });
    expect(lib.files.size).toBe(0);
    // Taken files wait in their own store, and come back to a record that turns up wanting one.
    expect([...q.rows.keys()].sort()).toEqual(["a", "c"]);
    lib.missing.add("a");
    expect(await sweepOrphans(lib, 2 * HOUR + 1, q)).toMatchObject({ healed: 1 });
    expect(await lib.stored.get("a")?.text()).toBe("a");
    expect(q.rows.has("a")).toBe(false);
  });
});
