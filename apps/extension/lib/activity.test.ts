import { describe, expect, it } from "vitest";
import { addActivity, chipLabel, describeActivity, diffIds, MAX_DAYS, recordActivity, loadActivity, type ActivityEvent } from "./activity";

const at = (s: string) => new Date(s);
let n = 0;
const id = () => `e${++n}`;

describe("activity", () => {
  it("merges keeps on the same site within an hour, newest first", () => {
    let list = addActivity([], { kind: "kept", ids: ["a"], site: "reddit.com" }, at("2026-12-02T10:00:00Z"), id);
    list = addActivity(list, { kind: "kept", ids: ["b"], site: "reddit.com" }, at("2026-12-02T10:20:00Z"), id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ count: 2, ids: ["b", "a"], at: "2026-12-02T10:20:00.000Z" });
    list = addActivity(list, { kind: "kept", ids: ["c"], site: "x.com" }, at("2026-12-02T10:21:00Z"), id);
    list = addActivity(list, { kind: "kept", ids: ["d"], site: "x.com" }, at("2026-12-02T11:30:00Z"), id);
    expect(list.map((e) => e.count)).toEqual([1, 1, 2]);
  });

  it("never merges sync events and ignores empty changes", () => {
    let list = addActivity([], { kind: "arrived", ids: ["a"] }, at("2026-12-02T10:00:00Z"), id);
    list = addActivity(list, { kind: "arrived", ids: ["b"] }, at("2026-12-02T10:01:00Z"), id);
    list = addActivity(list, { kind: "removed", ids: [] }, at("2026-12-02T10:02:00Z"), id);
    expect(list).toHaveLength(2);
  });

  it("drops events older than the window", () => {
    const old: ActivityEvent = { id: "o", at: "2026-10-01T00:00:00Z", kind: "kept", count: 1, ids: ["x"] };
    const list = addActivity([old], { kind: "arrived", ids: ["a"] }, at("2026-12-02T10:00:00Z"), id);
    expect(list.map((e) => e.id)).not.toContain("o");
    expect(MAX_DAYS).toBe(30);
  });

  it("diffs snapshots", () => {
    expect(diffIds(new Set(["a", "b"]), new Set(["b", "c"]))).toEqual({ arrived: ["c"], removed: ["a"] });
  });

  it("says it in words", () => {
    const now = at("2026-12-03T12:00:00");
    const e: ActivityEvent = { id: "1", at: new Date("2026-12-02T18:40:00").toISOString(), kind: "arrived", count: 12, ids: [] };
    expect(describeActivity(e)).toBe("12 pictures arrived from your other devices");
    expect(chipLabel(e, now)).toMatch(/^Arrived yesterday/);
    expect(describeActivity({ ...e, kind: "kept", site: "reddit.com", count: 3 })).toBe("You kept 3 on reddit.com");
  });

  it("records one after another without losing writes", async () => {
    const data: Record<string, unknown> = {};
    const store = { get: async () => ({ ...data }), set: async (items: Record<string, unknown>) => void Object.assign(data, items) };
    await Promise.all([
      recordActivity(store, { kind: "arrived", ids: ["a"] }),
      recordActivity(store, { kind: "removed", ids: ["b"] }),
    ]);
    expect((await loadActivity(store)).map((e) => e.kind)).toEqual(["removed", "arrived"]);
  });
});
