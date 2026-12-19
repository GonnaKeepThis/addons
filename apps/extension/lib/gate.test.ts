import { describe, expect, it } from "vitest";
import { type Feature, gate } from "./gate";

const caption: Feature = { id: "ai-caption", needs: ["ai.edit"], whenMissing: "explain", settings: "connect-ai", lockedHint: "Connect an image model to change captions with AI." };
const retry: Feature = { id: "sync-retry", needs: ["sync"], whenMissing: "hide", settings: "sync", lockedHint: "" };

describe("gate", () => {
  it("is on when everything needed is set up", () => {
    expect(gate(caption, new Set(["ai.edit"]), { pointOfUse: true })).toEqual({ state: "on" });
  });
  it("explains at the point of use, with a link to the exact section", () => {
    expect(gate(caption, new Set(), { pointOfUse: true })).toEqual({ state: "locked", hint: caption.lockedHint, href: "options.html#connect-ai" });
  });
  it("stays out of every other list", () => {
    expect(gate(caption, new Set(), { pointOfUse: false })).toEqual({ state: "hidden" });
  });
  it("hides what only makes sense once set up", () => {
    expect(gate(retry, new Set(), { pointOfUse: true })).toEqual({ state: "hidden" });
  });
  it("needs every capability", () => {
    expect(gate({ ...caption, needs: ["ai.edit", "ai.edit.multi"] }, new Set(["ai.edit"]), { pointOfUse: true }).state).toBe("locked");
  });
});
