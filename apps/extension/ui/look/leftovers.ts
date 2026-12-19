import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Leftovers from the sticker shop: a colour, typeface, corner radius or
 * offset shadow written straight into a page or overlay instead of coming
 * from ui/tokens.css. leftovers.test.ts counts them per file against a
 * baseline (leftovers.baseline.json) and fails when a file gains one.
 *
 * Exempt: the token and font files themselves, tests, and content that is a
 * picture rather than chrome (canvas drawing of captions, demo data).
 */
export const EXEMPT = new Set([
  "ui/tokens.css",
  "ui/look/fonts.css",
  "ui/look/leftovers.ts",
  // The words drawn on a meme are part of the picture, not the look.
  "../../packages/gifmaker/src/draw.ts",
  // Demo pictures are pictures.
  "../../packages/library/src/seed.ts",
  "entrypoints/library/demo.ts",
]);

export const ROOTS = ["entrypoints", "lib", "ui", "../../packages/gifmaker/src", "../../packages/library/src"];

const RULES: [string, RegExp][] = [
  ["colour", /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\b(?=[\s;,)"'`}]|$)|\b(?:rgba?|hsla?)\(\s*\d/g],
  ["typeface", /font-family:(?!\s*(?:var\(|inherit))[^;"'`}]+/g],
];

// Comments, and alpha masks (their black is coverage, not a colour).
const strip = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/(?:-webkit-)?mask(?:-image)?:[^;"'`}]*/g, "");

/** Hits per rule for one source text. */
export function leftovers(src: string): string[] {
  const text = strip(src);
  const hits: string[] = [];
  for (const [name, re] of RULES) for (const m of text.matchAll(re)) hits.push(`${name}: ${m[0].trim()}`);
  // An offset shadow is a leftover unless its colour is a token (the selection mark is one).
  for (const m of text.matchAll(/box-shadow:\s*-?[1-9][\d.]*px\s+-?\d[^;"'`}]*/g)) {
    if (!m[0].includes("var(")) hits.push(`offset shadow: ${m[0].trim()}`);
  }
  // A radius may only be tokens and zeros.
  for (const m of text.matchAll(/border-radius:([^;"'`}]+)/g)) {
    if (m[1]!.replace(/var\([^)]*\)/g, "").replace(/\b0(px)?\b/g, "").trim()) hits.push(`radius: ${m[0].trim()}`);
  }
  return hits;
}

/** Every scanned file (relative to apps/extension) with its hits. */
export function scan(dir: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(css|tsx?)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        const rel = relative(dir, p);
        if (EXEMPT.has(rel)) continue;
        const hits = leftovers(readFileSync(p, "utf8"));
        if (hits.length) out[rel] = hits;
      }
    }
  };
  for (const r of ROOTS) walk(join(dir, r));
  return out;
}
