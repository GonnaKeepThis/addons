import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { leftovers, scan } from "./leftovers";

/**
 * No new hard-coded colours, typefaces, radii or offset shadows outside
 * ui/tokens.css. leftovers.baseline.json holds what each file still had when
 * the look landed; a file may go down, never up. When you clean a file,
 * lower (or delete) its number so it stays clean.
 */
const app = fileURLToPath(new URL("../..", import.meta.url));
const baseline: Record<string, number> = JSON.parse(readFileSync(new URL("./leftovers.baseline.json", import.meta.url), "utf8"));

describe("leftovers from the old look", () => {
  it("spots each kind", () => {
    expect(leftovers("a { color: #17131f; }")).toHaveLength(1);
    expect(leftovers("a { background: rgb(15 13 20 / 0.8); }")).toHaveLength(1);
    expect(leftovers("a { font-family: Inter, sans-serif; }")).toHaveLength(1);
    expect(leftovers("a { border-radius: 50%; }")).toHaveLength(1);
    expect(leftovers("a { box-shadow: 3px 3px 0 #17131f; }")).toHaveLength(2);
    expect(leftovers("a { box-shadow: 3px 3px 0 var(--gk-sel); }")).toEqual([]);
    expect(leftovers("a { mask-image: linear-gradient(#000, transparent); }")).toEqual([]);
    expect(leftovers("a { color: var(--gk-ink); font-family: var(--gk-font-facts); border-radius: var(--gk-r); box-shadow: 0 0 0 2px var(--gk-act); }")).toEqual([]);
    expect(leftovers("location.hash.slice(1); `#gkt=${key}`")).toEqual([]);
  });

  it("no file gains a hard-coded look value", () => {
    const now = scan(app);
    const grown = Object.entries(now)
      .filter(([file, hits]) => hits.length > (baseline[file] ?? 0))
      .map(([file, hits]) => `${file}: ${hits.length} (baseline ${baseline[file] ?? 0})\n    ${hits.join("\n    ")}`);
    expect(grown, "use a token from ui/tokens.css instead").toEqual([]);
  });
});
