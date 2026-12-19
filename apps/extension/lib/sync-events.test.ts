import { describe, expect, it } from "vitest";
import { idleLine, type SyncEvent } from "./sync-events";

const event = (at: string, message: string, state: "ok" | "error" = "ok"): SyncEvent => ({ at, browser: "Chrome on Mac", target: "elsewhere", state, arrived: 0, sent: 0, removedHere: 0, removedThere: 3, files: 0, message });
const now = new Date("2026-12-04T09:45:00.000Z");

describe("idleLine", () => {
  it("points back at the sync that just did the work", () => {
    const line = idleLine([event("2026-12-04T09:41:00.000Z", "Synced: 3 removed.")], now);
    expect(line).toMatch(/^Up to date\. The sync at .+ did it: 3 removed\.$/);
  });

  it("stays plain when the last work is old, failed, or there is none", () => {
    expect(idleLine([], now)).toBe("Up to date.");
    expect(idleLine([event("2026-12-04T08:00:00.000Z", "Synced: 3 removed.")], now)).toBe("Up to date.");
    expect(idleLine([event("2026-12-04T09:44:00.000Z", "Couldn't reach it.", "error")], now)).toBe("Up to date.");
  });
});
