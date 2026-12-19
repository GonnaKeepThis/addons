import { describe, expect, it } from "vitest";
import { GROUPS, overallStatus, ROWS, type RowStatus, rowLine, rowLineParts, sheetFromHash } from "./control-center";
import { allFeatures } from "./features";

describe("Control Center index", () => {
  it("nine rows in three groups, in the ruled order; a build's extras add theirs", () => {
    expect(GROUPS().map((g) => [g.title, g.rows.map((r) => r.title)])).toEqual([
      ["Your library", ["Keeping", "Folder", "Sync"]],
      ["On pages", ["Buttons", "Picker", "Sites"]],
      ["Extras", ["AI", "Look", "Help"]],
    ]);
  });

  it("lists every power the registry knows: no feature without a row", () => {
    const shown = new Set(ROWS().map((r) => r.feature.id));
    expect(allFeatures().map((f) => f.id).filter((id) => !shown.has(id))).toEqual([]);
  });

  it("the pill: all in order, one name, or a count", () => {
    const row = (id: RowStatus["id"], title: string, state?: "off" | "ready" | "needs-you"): RowStatus => ({ id, title, ...(state ? { readiness: { state, line: "x" } } : {}) });
    expect(overallStatus([row("sync", "Sync", "off"), row("ai", "AI")]).state).toBe("ready");
    expect(overallStatus([row("sync", "Sync", "needs-you"), row("ai", "AI", "ready")]).line).toBe("Sync needs you");
    const two = overallStatus([row("sync", "Sync", "needs-you"), row("ai", "AI", "needs-you")]);
    expect(two).toMatchObject({ state: "needs-you", line: "2 need you", needs: ["sync", "ai"] });
  });

  it("a row still loading has no line, never an off", () => {
    expect(rowLine({ id: "folder", title: "Folder" })).toBe("");
    expect(rowLine(undefined)).toBe("");
  });

  it("sync off drops the call to action; Help names the diary; needs-you says why", () => {
    expect(rowLine({ id: "sync", title: "Sync", readiness: { state: "off", line: "Only on this device · sync" } })).toBe("Only on this device · the same library on every device");
    expect(rowLine({ id: "lab", title: "Help", readiness: { state: "ready", line: "On, with your search words" } })).toBe("Usage diary on, with your search words");
    expect(rowLine({ id: "lab", title: "Help", readiness: { state: "off", line: "Off" } })).toBe("Usage diary off · your own habits, kept here");
    expect(rowLine({ id: "folder", title: "Folder", readiness: { state: "needs-you", line: "Downloads/x · 2 files", why: "waits" }, detail: "d" })).toBe("Downloads/x · 2 files · waits · d");
  });

  it("parts: the registry line is the fact, why and what-for are clauses", () => {
    expect(rowLineParts({ id: "sync", title: "Sync", readiness: { state: "off", line: "Only on this device · sync" } })).toEqual([
      { text: "Only on this device", kind: "fact" },
      { text: "the same library on every device", kind: "clause" },
    ]);
    expect(rowLineParts({ id: "lab", title: "Help", readiness: { state: "ready", line: "On, with your search words" } })[0]!.kind).toBe("clause");
    expect(rowLineParts({ id: "folder", title: "Folder", readiness: { state: "needs-you", line: "Downloads/x", why: "waits for a click" }, detail: "2 files" }).map((p) => p.kind)).toEqual(["fact", "clause", "fact"]);
  });

  it("old addresses open the sheet that now holds them", () => {
    expect(sheetFromHash("#saving")).toEqual({ sheet: "keeping" });
    expect(sheetFromHash("#ai")).toEqual({ sheet: "ai", view: "details" });
    expect(sheetFromHash("#connect-ai")).toEqual({ sheet: "ai" });
    expect(sheetFromHash("#join-sync?code=abc")).toEqual({ sheet: "sync" });
    expect(sheetFromHash("#diary")).toEqual({ sheet: "lab" });
    expect(sheetFromHash("#nowhere")).toBeUndefined();
  });
});
