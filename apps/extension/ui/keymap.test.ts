import { describe, expect, it } from "vitest";
import { actionFor, comboLabel, hintPairs, type ItemAction, KEYMAP, type Surface } from "./keymap";

const key = (k: string, m: { mod?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  key: k,
  metaKey: !!m.mod,
  ctrlKey: false,
  shiftKey: !!m.shift,
  altKey: !!m.alt,
});
const SURFACES: Surface[] = ["picker", "library", "detail"];

describe("the key map", () => {
  it("sends with Enter in a picker and opens with it in the library", () => {
    expect(actionFor("picker", key("Enter"))).toBe("send");
    expect(actionFor("library", key("Enter"))).toBe("open");
  });

  it("copies, downloads and opens with the same modifier keys everywhere they exist", () => {
    for (const s of SURFACES) {
      expect(actionFor(s, key("c", { mod: true }))).toBe("copy");
      expect(actionFor(s, key("Enter", { shift: true }))).toBe("download");
      // ⌘/Ctrl+D stays the browser's bookmark key.
      expect(actionFor(s, key("d", { mod: true }))).toBeUndefined();
    }
    expect(actionFor("picker", key("Enter", { mod: true }))).toBe("open");
    expect(actionFor("library", key("Enter", { mod: true }))).toBe("open");
    // Ctrl counts as the modifier off the Mac.
    expect(actionFor("picker", { ...key("c"), ctrlKey: true })).toBe("copy");
  });

  it("leaves bare letters to the search box in a picker", () => {
    for (const k of ["c", "d", "f", "s"]) expect(actionFor("picker", key(k))).toBeUndefined();
    expect(actionFor("library", key("C"))).toBe("copy");
    expect(actionFor("detail", key("d"))).toBe("download");
  });

  it("never gives one key two meanings on one surface", () => {
    for (const s of SURFACES) {
      const seen = new Map<string, ItemAction>();
      for (const [action, bySurface] of Object.entries(KEYMAP) as [ItemAction, (typeof KEYMAP)[ItemAction]][]) {
        for (const c of bySurface[s] ?? []) {
          const id = comboLabel(c, true);
          expect(seen.get(id), `${s}: ${id}`).toBeUndefined();
          seen.set(id, action);
        }
      }
    }
  });

  it("says Send, Copy, Open and Download in a picker's hint row", () => {
    expect(hintPairs("picker", ["send", "copy", "open", "download"], true)).toEqual([
      ["↵", "send"],
      ["⌘C", "copy"],
      ["⌘↵", "open"],
      ["⇧↵", "download"],
    ]);
    expect(hintPairs("picker", ["open"], false)).toEqual([["Ctrl+↵", "open"]]);
    // No send in the library: there is no reply to send to.
    expect(hintPairs("library", ["send", "open"], true)).toEqual([["↵", "open"]]);
  });
});
