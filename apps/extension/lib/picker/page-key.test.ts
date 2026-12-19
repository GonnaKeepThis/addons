// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { installPickerKey } from "./page-key";

describe("picker shortcut heard by the page", () => {
  it("toggles on Option+Shift+K even when Option typed a symbol, and keeps it from the editor", async () => {
    Object.defineProperty(window.navigator, "platform", { value: "MacIntel", configurable: true });
    const api = { runtime: { sendMessage: vi.fn(async () => ({ all: { "open-picker": "Alt+Shift+K" } })) } };
    const toggle = vi.fn();
    const remove = installPickerKey(api, toggle);
    await Promise.resolve();
    await Promise.resolve();
    const box = document.createElement("div");
    box.contentEditable = "true";
    document.body.append(box);
    const typed = vi.fn();
    box.addEventListener("keydown", typed);
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      box.dispatchEvent(e);
      return e;
    };
    const hit = press({ key: "", code: "KeyK", altKey: true, shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(hit.defaultPrevented).toBe(true);
    expect(typed).not.toHaveBeenCalled();
    press({ key: "K", code: "KeyK", shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    remove();
    press({ key: "", code: "KeyK", altKey: true, shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
