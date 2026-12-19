import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SITES_FILE, sitesJson } from "./sites";
import { storeSites } from "../../apps/extension/lib/site-list";

describe("store/sites.json", () => {
  it("is what lib/site-list.ts offers in a store build (run pnpm store:sites when this fails)", () => {
    expect(readFileSync(SITES_FILE, "utf8")).toBe(sitesJson());
  });

  it("offers Keep buttons only on sites out of trial, and the picker shortcut sites only in Firefox", () => {
    const s = storeSites();
    expect(s.always).toEqual(["Reddit"]);
    expect(s.keepOptIn).not.toContain("YouTube");
    for (const name of s.pickerShortcutFirefox) expect(s.keepOptIn).not.toContain(name);
    for (const name of s.sendingChecked) expect(s.named).toContain(name);
  });
});
