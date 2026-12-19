import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { woff2CodePoints } from "./woff2";

/**
 * Every bundled font file must draw Romanian. A face without ș or ț would
 * fall back to another font mid-word, which nobody would notice in English
 * screenshots. Reads the cmap straight out of each woff2 (ui/look/woff2.ts).
 */

const require = createRequire(import.meta.url);
const ROMANIAN = "șțȘȚăĂâÂîÎ";

const css = readFileSync(new URL("./fonts.css", import.meta.url), "utf8");
const faces = [...css.matchAll(/font-family: "([^"]+)";[\s\S]*?src: url\("([^"]+)"\)/g)].map((m) => ({ family: m[1]!, file: m[2]! }));

describe("bundled typefaces", () => {
  it("fonts.css names the four families, two subsets each", () => {
    expect(new Set(faces.map((f) => f.family))).toEqual(new Set(["GK Newsreader", "GK Archivo", "GK Plex Mono", "GK Space Mono"]));
    expect(faces).toHaveLength(8);
  });

  it.each(["GK Newsreader", "GK Archivo", "GK Plex Mono", "GK Space Mono"])("%s draws Romanian ș ț ă â î", (family) => {
    const points = new Set<number>();
    for (const f of faces.filter((x) => x.family === family)) {
      for (const cp of woff2CodePoints(readFileSync(require.resolve(f.file)))) points.add(cp);
    }
    const missing = [...ROMANIAN].filter((ch) => !points.has(ch.codePointAt(0)!));
    expect(missing, `${family} lacks ${missing.join(" ")}`).toEqual([]);
    // and the plain Latin a sentence needs
    expect([..."Kept. Gonna keep this, 0123456789"].every((ch) => points.has(ch.codePointAt(0)!))).toBe(true);
  });
});
