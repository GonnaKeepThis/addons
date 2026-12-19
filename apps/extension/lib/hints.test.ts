import { describe, expect, it } from "vitest";
import { firstKeepHint, takeHint } from "./hints";

describe("hints", () => {
  it("shows a hint once per device", async () => {
    const values: Record<string, unknown> = {};
    const store = { get: async (k: string) => ({ [k]: values[k] }), set: async (i: Record<string, unknown>) => void Object.assign(values, i) };
    expect(await takeHint(store, "first-keep")).toBe(true);
    expect(await takeHint(store, "first-keep")).toBe(false);
  });
  it("names the shortcut as the platform writes it, or the right-click way", () => {
    expect(firstKeepHint("Alt+Shift+K", true)).toContain("⌥⇧K");
    expect(firstKeepHint("Alt+Shift+K", false)).toContain("Alt+Shift+K");
    expect(firstKeepHint("", false)).toContain("right-click");
  });
});
