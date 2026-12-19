import { describe, expect, it, vi } from "vitest";
import { openPickerInTab, PICKER_MENU, PICKER_SCRIPT, registerPickerMenu } from "./open";

const api = (overrides: Record<string, unknown> = {}) => ({
  scripting: { executeScript: vi.fn(async () => []) },
  tabs: { create: vi.fn(async () => ({})) },
  runtime: { getURL: (p: string) => `chrome-extension://x${p}` },
  ...overrides,
});

describe("openPickerInTab", () => {
  it("injects the picker script into the tab", async () => {
    const a = api();
    expect(await openPickerInTab(a, { id: 4 })).toBe("injected");
    expect(a.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 4 }, files: [PICKER_SCRIPT] });
  });

  it("uses tabs.executeScript where there is no scripting API (Firefox MV2)", async () => {
    const executeScript = vi.fn(async () => []);
    const a = { ...api(), scripting: undefined, tabs: { create: vi.fn(), executeScript } };
    expect(await openPickerInTab(a, { id: 2 })).toBe("injected");
    expect(executeScript).toHaveBeenCalledWith(2, { file: PICKER_SCRIPT });
  });

  it("opens the library where scripts cannot run", async () => {
    const a = api({ scripting: { executeScript: vi.fn(async () => Promise.reject(new Error("Cannot access a chrome:// URL"))) } });
    expect(await openPickerInTab(a, { id: 1, url: "chrome://settings" })).toBe("library");
    expect(a.tabs.create).toHaveBeenCalledWith({ url: "chrome-extension://x/library.html" });
  });

  it("lets a page of the add-on's own open its picker, and opens the library when none answers", async () => {
    const refuse = { executeScript: vi.fn(async () => Promise.reject(new Error("Cannot access contents of the page"))) };
    const a = api({ scripting: refuse });
    expect(await openPickerInTab(a, { id: 3 }, undefined, async (id) => id === 3)).toBe("page");
    expect(a.tabs.create).not.toHaveBeenCalled();
    const b = api({ scripting: refuse });
    expect(await openPickerInTab(b, { id: 3 }, undefined, async () => Promise.reject(new Error("no receiver")))).toBe("library");
    expect(b.tabs.create).toHaveBeenCalled();
  });

  it("injects into the frame whose text box was right-clicked", async () => {
    const a = api();
    await openPickerInTab(a, { id: 4 }, 7);
    expect(a.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 4, frameIds: [7] }, files: [PICKER_SCRIPT] });
    const executeScript = vi.fn(async () => []);
    await openPickerInTab({ ...api(), scripting: undefined, tabs: { create: vi.fn(), executeScript } }, { id: 2 }, 7);
    expect(executeScript).toHaveBeenCalledWith(2, { file: PICKER_SCRIPT, frameId: 7 });
  });
});

describe("registerPickerMenu", () => {
  it("adds the picker to the right-click menu of text boxes on web pages", () => {
    const create = vi.fn();
    registerPickerMenu({ create });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ id: PICKER_MENU, contexts: ["editable"], documentUrlPatterns: ["http://*/*", "https://*/*"] }));
  });
});
