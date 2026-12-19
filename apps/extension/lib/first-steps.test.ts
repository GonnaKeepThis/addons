import { describe, expect, it } from "vitest";
import { firstSteps, isOnToolbar } from "./first-steps";

describe("first steps", () => {
  it("ticks what was actually done", () => {
    expect(firstSteps([], false)).toMatchObject({ kept: false, sent: false, safe: false, done: 0 });
    expect(firstSteps([{ usage: { count: 0, recent: [] } }], false)).toMatchObject({ kept: true, sent: false, done: 1 });
    expect(firstSteps([{}, { usage: { count: 2, recent: [] } }] as never, true)).toMatchObject({ kept: true, sent: true, safe: true, done: 3 });
  });
  it("asks the browser whether the button is pinned, when it can", async () => {
    expect(await isOnToolbar(undefined)).toBeUndefined();
    expect(await isOnToolbar({ getUserSettings: async () => ({ isOnToolbar: false }) })).toBe(false);
    expect(await isOnToolbar({ getUserSettings: async () => Promise.reject(new Error("no")) })).toBeUndefined();
  });
});
