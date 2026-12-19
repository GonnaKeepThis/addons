import { describe, expect, it } from "vitest";
import { prettyShortcut } from "./shortcut-label";

describe("prettyShortcut", () => {
  it("writes Firefox's Mac names as the symbols on the keys", () => {
    expect(prettyShortcut("MacCtrl+Shift+K", true)).toBe("⌃⇧K");
    expect(prettyShortcut("Alt+Shift+K", true)).toBe("⌥⇧K");
    // In Firefox on a Mac "Ctrl" is Command.
    expect(prettyShortcut("Ctrl+Shift+K", true)).toBe("⇧⌘K");
    expect(prettyShortcut("Shift+MacCtrl+K", true)).toBe("⌃⇧K");
  });
  it("leaves Chrome's Mac form and other computers alone", () => {
    expect(prettyShortcut("⌥⇧K", true)).toBe("⌥⇧K");
    expect(prettyShortcut("Alt+Shift+K", false)).toBe("Alt+Shift+K");
    expect(prettyShortcut("Hyper+K", true)).toBe("Hyper+K");
  });
});
