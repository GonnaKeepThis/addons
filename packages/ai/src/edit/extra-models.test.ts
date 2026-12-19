import { describe, expect, it } from "vitest";
import { actionAvailability, estimateEditUsd, type ExtraEditModels, findModel, pickModel, sharperModel, shareLine } from ".";

/** Picture models a build's extras might bring, on their own connection. */
const THEIRS: ExtraEditModels = {
  models: [
    { provider: "extra", model: "theirs-1", label: "Theirs", family: "gemini", maxInputs: 3, usdPerImage: 0, goodAt: "Edits", checked: true, allowance: true },
    { provider: "extra", model: "theirs-pro", label: "Theirs Pro", family: "gemini", maxInputs: 3, usdPerImage: 0, goodAt: "Hard edits", checked: true, allowance: true },
  ],
  defaults: { ask: "theirs-1" },
  sharper: "theirs-pro",
};

describe("picture models the extras bring", () => {
  it("come after a key of the person's own, unless the person prefers them", () => {
    expect(pickModel("ask", ["extra"], undefined, THEIRS)?.model).toBe("theirs-1");
    expect(pickModel("ask", ["gemini", "extra"], undefined, THEIRS)?.provider).toBe("gemini");
    expect(pickModel("ask", ["gemini", "extra"], "extra", THEIRS)?.provider).toBe("extra");
    // A custom action runs on what Ask runs on.
    expect(pickModel("custom:x", ["extra"], undefined, THEIRS)?.model).toBe("theirs-1");
    // An action they have no model for stays with the keys.
    expect(pickModel("cut-out", ["extra"], undefined, THEIRS)).toBeUndefined();
    expect(sharperModel(findModel("extra", "theirs-1", THEIRS)!, ["extra"], THEIRS)?.model).toBe("theirs-pro");
  });

  it("are nothing without them", () => {
    expect(pickModel("ask", ["extra"])).toBeUndefined();
    expect(findModel("extra", "theirs-1")).toBeUndefined();
  });

  it("are priced as a share of the month, never in dollars, and never named as a key to get", () => {
    expect(estimateEditUsd(findModel("extra", "theirs-1", THEIRS)!, 2)).toBe(0);
    expect(shareLine(0.008)).toBe("under 1% of this month's AI");
    expect(shareLine(0.04)).toBe("about 4% of this month's AI");
    expect(shareLine(undefined)).toBe("from this month's AI");
    const locked = actionAvailability("ask", [], undefined, THEIRS);
    expect(locked.ok ? "" : locked.hint).toBe("Needs a Google Gemini or fal or OpenRouter key in the Control Center, AI.");
  });
});
