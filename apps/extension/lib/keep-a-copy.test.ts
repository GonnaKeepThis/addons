import { describe, expect, it } from "vitest";
import { copyNoteDue } from "./keep-a-copy";

describe("the keep-a-copy note", () => {
  it("shows at 25, then again at 100 and 500 after Not now, and never past 500", () => {
    expect(copyNoteDue(24, undefined)).toBe(false);
    expect(copyNoteDue(25, undefined)).toBe(true);
    // Not now at 30: quiet until 100.
    expect(copyNoteDue(99, 30)).toBe(false);
    expect(copyNoteDue(100, 30)).toBe(true);
    expect(copyNoteDue(499, 120)).toBe(false);
    expect(copyNoteDue(500, 120)).toBe(true);
    expect(copyNoteDue(5000, 500)).toBe(false);
  });

  it("reads the answer older builds stored (true) as given at 25", () => {
    expect(copyNoteDue(60, true)).toBe(false);
    expect(copyNoteDue(100, true)).toBe(true);
  });
});
