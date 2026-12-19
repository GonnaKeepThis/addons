import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isNewRelease, lineOf, notesFor } from "./what-changed";

const LOG = `# Changes

## 0.5 (unreleased)

The second one.

- The welcome page lets you keep and send for real.
- An empty picker shows **two** ways in.

## [0.4] - 2026-12-20
- First \`store\` release.
`;

describe("what changed", () => {
  it("reads one release line's section", () => {
    expect(notesFor(LOG, "0.5.0")).toEqual(["The welcome page lets you keep and send for real.", "An empty picker shows two ways in."]);
    expect(notesFor(LOG, "0.5.3.8266")).toHaveLength(2);
    expect(notesFor(LOG, "0.4.1")).toEqual(["First store release."]);
    expect(notesFor(LOG, "0.6.0")).toEqual([]);
    expect(notesFor("", "0.4.0")).toEqual([]);
    // 0.4 is not 0.41.
    expect(notesFor("## 0.41\n- no", "0.4.0")).toEqual([]);
  });
  it("speaks only for a newer release line", () => {
    expect(lineOf("0.4.0.8266")).toBe("0.4");
    expect(isNewRelease("0.3.0", "0.4.0")).toBe(true);
    expect(isNewRelease("0.4.0", "0.4.1")).toBe(false);
    expect(isNewRelease("0.4.0.1", "0.4.0.2")).toBe(false);
    expect(isNewRelease(undefined, "0.4.0")).toBe(false);
    expect(isNewRelease("0.5.0", "0.4.9")).toBe(false);
    expect(isNewRelease("0.9.0", "0.10.0")).toBe(true);
  });
  it("finds the running line in the repository's changelog", () => {
    const log = readFileSync(join(import.meta.dirname, "../../../CHANGELOG.md"), "utf8");
    const version = (JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8")) as { version: string }).version;
    expect(notesFor(log, version).length).toBeGreaterThan(0);
  });
});
