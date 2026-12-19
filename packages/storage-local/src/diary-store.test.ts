import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { DiaryStore } from "./diary-store";

const store = (opts = {}) => new DiaryStore({ name: "diary-test", indexedDB: new IDBFactory(), IDBKeyRange, ...opts });

describe("DiaryStore", () => {
  it("appends, lists in order, wipes and restores", async () => {
    const s = store();
    await s.add({ at: "2026-11-28T10:00:00.000Z", kind: "keep" });
    await s.add({ at: "2026-11-28T10:01:00.000Z", kind: "picker" });
    const rows = await s.all();
    expect(rows.map((r) => r.kind)).toEqual(["keep", "picker"]);
    expect((await s.latest("picker"))?.at).toBe("2026-11-28T10:01:00.000Z");
    await s.clear();
    expect(await s.count()).toBe(0);
    await s.restore(rows);
    expect((await s.all()).map((r) => r.kind)).toEqual(["keep", "picker"]);
  });

  it("drops events past the age and count limits", async () => {
    const s = store({ keepDays: 30, maxEvents: 2 });
    await s.add({ at: "2026-01-01T00:00:00.000Z", kind: "old" });
    for (const kind of ["a", "b", "c"]) await s.add({ at: "2026-11-28T10:00:00.000Z", kind });
    await s.prune(new Date("2026-11-28T12:00:00.000Z"));
    expect((await s.all()).map((r) => r.kind)).toEqual(["b", "c"]);
  });
});
