import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notesFor } from "./notes";

const repo = join(import.meta.dirname, "../..");

describe("store notes from CHANGELOG.md", () => {
  it("takes the section of the version's line", () => {
    const log = "# Changes\n\n## 0.5 (unreleased)\n\n- five\n\n## 0.4 (2027-01-02)\n\n- four\n";
    expect(notesFor(log, "0.4.8312")).toBe("- four");
    expect(notesFor(log, "0.5.0")).toBe("- five");
    expect(notesFor(log, "0.6.0")).toBeUndefined();
  });

  it("has a section for the add-on's current line, whose lines never speak as we", () => {
    const version = (JSON.parse(readFileSync(join(repo, "apps/extension/package.json"), "utf8")) as { version: string }).version;
    const notes = notesFor(readFileSync(join(repo, "CHANGELOG.md"), "utf8"), version);
    expect(notes).toBeTruthy();
    expect(notes).not.toMatch(/\b(we|we're|we've|our|us)\b/i);
  });
});
