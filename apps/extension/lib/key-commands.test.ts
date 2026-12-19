import { describe, expect, it, vi } from "vitest";
import { dispatchCommand, switchCommands } from "./key-commands";
import { OVERLAY_KEY, TOGGLE_OVERLAY_COMMAND, KEEP_FOCUSED_COMMAND } from "./overlay-settings";
import { memoryPlatform } from "./platform/memory";
import { PICKER_COMMAND } from "./picker/open";
import { THREAD_MAP_COMMAND, THREAD_MAP_KEY } from "./thread-map-settings";

const reddit = { id: 1, url: "https://www.reddit.com/r/x/comments/1/t/" };
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("key commands", () => {
  it("leaves the Keep buttons alone for every other command", async () => {
    const p = memoryPlatform({ data: { [OVERLAY_KEY]: { enabled: true, hiddenOn: [] } } });
    const others = { [PICKER_COMMAND]: vi.fn(), "open-sidebar": vi.fn(), [KEEP_FOCUSED_COMMAND]: vi.fn() };
    for (const command of [PICKER_COMMAND, "open-sidebar", THREAD_MAP_COMMAND, KEEP_FOCUSED_COMMAND, "_execute_action", "unknown"])
      dispatchCommand(command, reddit, { ...others, ...switchCommands(p.storage) });
    await settle();
    expect(p.data.get(OVERLAY_KEY)).toEqual({ enabled: true, hiddenOn: [] });
    expect(others[PICKER_COMMAND]).toHaveBeenCalledOnce();
    expect(others[KEEP_FOCUSED_COMMAND]).toHaveBeenCalledWith(reddit);
  });

  it("the toggle flips the Keep buttons and nothing else", async () => {
    const p = memoryPlatform({ data: { [OVERLAY_KEY]: { enabled: true, hiddenOn: [] } } });
    expect(dispatchCommand(TOGGLE_OVERLAY_COMMAND, reddit, switchCommands(p.storage))).toBe(true);
    await settle();
    expect(p.data.get(OVERLAY_KEY)).toEqual({ enabled: false, hiddenOn: [] });
    expect(p.data.has(THREAD_MAP_KEY)).toBe(false);
  });

  it("the thread map key flips only the thread map", async () => {
    const p = memoryPlatform();
    dispatchCommand(THREAD_MAP_COMMAND, reddit, switchCommands(p.storage));
    await settle();
    expect(p.data.get(THREAD_MAP_KEY)).toEqual({ shown: true });
    expect(p.data.has(OVERLAY_KEY)).toBe(false);
  });

  it("an inherited name is not a command", () => {
    expect(dispatchCommand("toString", undefined, {})).toBe(false);
  });
});
