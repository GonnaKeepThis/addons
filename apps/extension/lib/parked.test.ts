import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parkedIn, PARKED } from "./parked";

const g = globalThis as { __GK_UNPARK__?: string };

describe("parked features", () => {
  it("GONNAKEEPTHIS_UNPARK brings back all, some, or none", () => {
    expect([...parkedIn("")]).toEqual([...PARKED]);
    expect(parkedIn("all").size).toBe(0);
    expect(parkedIn(" omnibox , diary")).toEqual(new Set(PARKED.filter((f) => f !== "omnibox" && f !== "diary")));
  });

  describe("in a build that parks them", () => {
    let before: string | undefined;
    beforeEach(() => {
      before = g.__GK_UNPARK__;
      g.__GK_UNPARK__ = "";
      vi.resetModules();
    });
    afterEach(() => {
      g.__GK_UNPARK__ = before;
      vi.resetModules();
    });

    it("the Control Center keeps nine rows; parked rows and their addresses are gone", async () => {
      const cc = await import("./control-center");
      expect(cc.GROUPS().map((gr) => [gr.title, gr.rows.map((r) => r.title)])).toEqual([
        ["Your library", ["Keeping", "Folder", "Sync"]],
        // Sites stays for YouTube (being tried in daily builds) though Bluesky is parked.
        ["On pages", ["Buttons", "Picker", "Sites"]],
        ["Extras", ["AI", "Look", "Help"]],
      ]);
      // Keeping stays for the new-Reddit-saves switch, with the file-or-link choice parked.
      expect(cc.sheetFromHash("#saving")).toEqual({ sheet: "keeping" });
      expect(cc.sheetFromHash("#sites")).toEqual({ sheet: "sites" });
      expect(cc.sheetFromHash("#diary")).toEqual({ sheet: "lab" });
      expect(cc.rowLine({ id: "lab", title: "Help", readiness: { state: "ready", line: "On" } })).toBe(cc.HELP_LINE);
    });

  });
});
