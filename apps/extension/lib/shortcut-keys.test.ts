// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installShortcutFallback, matchesShortcut, parseShortcut, runCommandOnce, RUN_COMMAND_MESSAGE, SHORTCUTS_MESSAGE } from "./shortcut-keys";

/** What a Mac sends for Option+Shift+<letter>: the Option character, not the letter. */
const macOptionShift = (key: string, code: string) => ({ key, code, altKey: true, shiftKey: true, ctrlKey: false, metaKey: false });

describe("parseShortcut", () => {
  it("reads Firefox and Windows/Linux Chrome strings", () => {
    expect(parseShortcut("Alt+Shift+K", false)).toEqual({ alt: true, shift: true, ctrl: false, meta: false, key: "K" });
    expect(parseShortcut("Ctrl+Shift+Comma", false)).toEqual({ alt: false, shift: true, ctrl: true, meta: false, key: "Comma" });
  });

  it("reads Chrome's Mac symbols", () => {
    expect(parseShortcut("⌥⇧K", true)).toEqual({ alt: true, shift: true, ctrl: false, meta: false, key: "K" });
    expect(parseShortcut("⌘⇧S", true)).toEqual({ alt: false, shift: true, ctrl: false, meta: true, key: "S" });
  });

  it("treats Firefox's Ctrl as Command and MacCtrl as Control on a Mac", () => {
    expect(parseShortcut("Ctrl+Shift+K", true)?.meta).toBe(true);
    expect(parseShortcut("MacCtrl+Shift+K", true)).toMatchObject({ ctrl: true, meta: false });
  });

  it("ignores unset shortcuts and ones without a modifier", () => {
    expect(parseShortcut("", false)).toBeUndefined();
    expect(parseShortcut(undefined, false)).toBeUndefined();
    expect(parseShortcut("Shift+K", false)).toBeUndefined();
  });
});

describe("matchesShortcut", () => {
  const altShift = (letter: string) => parseShortcut(`Alt+Shift+${letter}`, true)!;

  it("matches the real Mac key events for all three shortcuts", () => {
    // Option+Shift+K, S, H on a US/ABC layout.
    expect(matchesShortcut(macOptionShift("", "KeyK"), altShift("K"))).toBe(true);
    expect(matchesShortcut(macOptionShift("Í", "KeyS"), altShift("S"))).toBe(true);
    expect(matchesShortcut(macOptionShift("Ó", "KeyH"), altShift("H"))).toBe(true);
  });

  it("matches Windows and Linux, where Alt leaves the letter alone", () => {
    expect(matchesShortcut(macOptionShift("K", "KeyK"), altShift("K"))).toBe(true);
  });

  it("follows the layout's letter over the physical key (Dvorak K sits on V)", () => {
    expect(matchesShortcut(macOptionShift("K", "KeyV"), altShift("K"))).toBe(true);
    expect(matchesShortcut(macOptionShift("T", "KeyK"), altShift("K"))).toBe(false);
  });

  it("needs exactly the shortcut's modifiers", () => {
    expect(matchesShortcut({ ...macOptionShift("K", "KeyK"), altKey: false }, altShift("K"))).toBe(false);
    expect(matchesShortcut({ ...macOptionShift("", "KeyK"), metaKey: true }, altShift("K"))).toBe(false);
    expect(matchesShortcut(macOptionShift("˚", "KeyK"), parseShortcut("Alt+K", true)!)).toBe(false);
  });

  it("matches digits and named keys", () => {
    expect(matchesShortcut(macOptionShift("›", "Digit4"), parseShortcut("Alt+Shift+4", true)!)).toBe(true);
    expect(matchesShortcut(macOptionShift("¯", "Comma"), parseShortcut("Alt+Shift+Comma", true)!)).toBe(true);
  });
});

describe("installShortcutFallback", () => {
  let remove: (() => void) | undefined;
  afterEach(() => {
    remove?.();
    document.body.innerHTML = "";
  });

  const setup = () => {
    const sendMessage = vi.fn(async (m: { type: string }) =>
      m.type === SHORTCUTS_MESSAGE ? { all: { "open-picker": "Alt+Shift+K", "keep-focused": "Alt+Shift+S", "toggle-keep-buttons": "Alt+Shift+H", other: "Alt+Shift+O" } } : true,
    );
    remove = installShortcutFallback({ runtime: { sendMessage } });
    return sendMessage;
  };

  /** A contenteditable inside an open shadow root, like Reddit's reply box. */
  const replyBox = () => {
    const host = document.createElement("shreddit-composer");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    const box = document.createElement("div");
    box.contentEditable = "true";
    root.append(box);
    box.focus();
    return box;
  };

  const press = (target: Element, init: KeyboardEventInit) => {
    const e = new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  };

  it("runs the picker for Option+Shift+K typed in a reply box, and keeps the Apple logo out of it", async () => {
    const send = setup();
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: SHORTCUTS_MESSAGE }));
    await Promise.resolve();
    const e = press(replyBox(), { key: "", code: "KeyK", altKey: true, shiftKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(send).toHaveBeenCalledWith({ type: RUN_COMMAND_MESSAGE, command: "open-picker" });
  });

  it("runs keep and hide too, and nothing for other keys or other commands", async () => {
    const send = setup();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    const box = replyBox();
    press(box, { key: "Í", code: "KeyS", altKey: true, shiftKey: true });
    press(box, { key: "Ó", code: "KeyH", altKey: true, shiftKey: true });
    const typed = press(box, { key: "K", code: "KeyK", shiftKey: true });
    const other = press(box, { key: "Ø", code: "KeyO", altKey: true, shiftKey: true });
    expect(typed.defaultPrevented).toBe(false);
    expect(other.defaultPrevented).toBe(false);
    expect(send.mock.calls.slice(1).map(([m]) => (m as { command?: string }).command)).toEqual(["keep-focused", "toggle-keep-buttons"]);
  });

  it("ignores key repeat", async () => {
    const send = setup();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    press(replyBox(), { key: "", code: "KeyK", altKey: true, shiftKey: true, repeat: true });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("runCommandOnce", () => {
  it("drops the second run when the browser and the page both caught one press", () => {
    let t = 1000;
    const once = runCommandOnce(350, () => t);
    const run = vi.fn();
    expect(once("open-picker", 3, run)).toBe(true);
    t += 20;
    expect(once("open-picker", 3, run)).toBe(false);
    expect(once("open-picker", 4, run)).toBe(true);
    t += 1000;
    expect(once("open-picker", 3, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(3);
  });
});
