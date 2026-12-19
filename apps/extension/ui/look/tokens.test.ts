import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, LOOKS, nextLook, parseLook, resolveLook } from "./look";

const tokens = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");
const base = readFileSync(new URL("../base.css", import.meta.url), "utf8");

/** The custom properties set in the block whose selector list contains `marker`. */
function block(marker: string): Record<string, string> {
  const at = tokens.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  const open = tokens.indexOf("{", at);
  const close = tokens.indexOf("\n}", open);
  const out: Record<string, string> = {};
  for (const m of tokens.slice(open + 1, close).matchAll(/(--gk-[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

const THEMES = { night: block(':host([data-theme="night"])'), day: block(':host([data-theme="day"])') };

function luminance(hex: string): number {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe("the two looks", () => {
  it("Day is the default in code and in CSS (no attribute = Day)", () => {
    expect(DEFAULT_LOOK).toBe("day");
    // The day block is also the one for :root and :host without an attribute.
    expect(tokens).toMatch(/:root,\s*:host,\s*:root\[data-theme="day"\],\s*:host\(\[data-theme="day"\]\)\s*\{/);
    expect(parseLook(undefined)).toBe(DEFAULT_LOOK);
  });

  it("System follows the computer; Day and Night stay put", () => {
    expect(resolveLook("system", true)).toBe("night");
    expect(resolveLook("system", false)).toBe("day");
    expect(resolveLook("day", true)).toBe("day");
    expect(resolveLook("night", false)).toBe("night");
    expect(LOOKS.map(nextLook)).toEqual(["night", "system", "day"]);
  });

  it("both looks set the same tokens", () => {
    expect(Object.keys(THEMES.day).sort()).toEqual(Object.keys(THEMES.night).sort());
  });

  it.each(Object.entries(THEMES))("%s: text on its ground reads at 4.5:1 or better", (_, t) => {
    const pairs: [string, string, string][] = [
      ["ink", "--gk-ink", "--gk-paper"],
      ["ink on panel", "--gk-ink", "--gk-panel"],
      ["ink-2", "--gk-ink-2", "--gk-paper"],
      ["ink-2 on panel", "--gk-ink-2", "--gk-panel"],
      ["ink-3", "--gk-ink-3", "--gk-paper"],
      ["ink-3 on panel", "--gk-ink-3", "--gk-panel"],
      ["main action", "--gk-on-act", "--gk-act"],
      ["needs you", "--gk-warn", "--gk-paper"],
      ["needs you, filled", "--gk-on-warn", "--gk-warn"],
      ["needs you on its pale ground", "--gk-warn", "--gk-warn-fill"],
      ["ink on the needs-you ground", "--gk-ink", "--gk-warn-fill"],
      ["the mark", "--gk-on-mark", "--gk-mark"],
      ["AI", "--gk-ai", "--gk-paper"],
      ["AI on panel", "--gk-ai", "--gk-panel"],
      ["toast", "--gk-paper", "--gk-ink"],
    ];
    for (const [name, fg, bg] of pairs) expect(contrast(t[fg]!, t[bg]!), `${name}: ${t[fg]} on ${t[bg]}`).toBeGreaterThanOrEqual(4.5);
  });

  it("needs-you is its own colour, never the stamp's", () => {
    for (const t of Object.values(THEMES)) expect(t["--gk-warn"]).not.toBe(t["--gk-mark"]);
  });

  it("night tilt is at most one degree, and off when motion is reduced", () => {
    expect(parseFloat(THEMES.night["--gk-tilt"]!)).toBeLessThanOrEqual(1);
    expect(tokens).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*:root,\s*:host\s*\{\s*--gk-tilt: 0deg;/);
  });

  it("night, turned down: nothing tilts but the stamp, 1px rules, the accent only for the selected or active thing", () => {
    const n = THEMES.night;
    expect(n["--gk-tilt"]).toBe("0deg");
    expect(n["--gk-lift-tilt"]).toBe("0deg");
    expect(n["--gk-rule"]).toBe("1px");
    expect(n["--gk-title-case"]).toBe("none");
    expect(n["--gk-ai"]).toBe(n["--gk-ink"]);
    expect(n["--gk-edge"]).not.toBe(n["--gk-ink"]);
    expect(n["--gk-control-edge"]).toBe(n["--gk-ink"]);
  });

  it("shared components name no typeface and no colour of their own", () => {
    const css = base.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css.match(/font-family:(?!\s*(var\(|inherit))[^;]+;/g) ?? []).toEqual([]);
    expect(css.match(/(?<![\w-])(serif|sans-serif|monospace|system-ui)\b/g) ?? []).toEqual([]);
    expect(css.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
    expect(css.match(/border-radius:(?!\s*var\()[^;]+;/g) ?? []).toEqual([]);
  });

  it("nothing in the shared components filters or blends a picture", () => {
    const css = base.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/(?<![\w-])filter:|mix-blend-mode|grayscale/);
  });
});
