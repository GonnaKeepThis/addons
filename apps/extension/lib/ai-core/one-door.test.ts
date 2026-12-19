import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Nothing of the person's reaches a provider except through the door
 * (door.ts). This reads the extension's own source: a call to a provider
 * anywhere else fails here, so a new feature cannot quietly go around the
 * rules the door keeps (the person's "not for AI", the sources they switched
 * on, the time limit, the ledger).
 */
const ROOT = join(__dirname, "../..");

/** Where a provider is called, and why that is all right. */
const ALLOWED: Record<string, string> = {
  "lib/enrich.ts": "tagging, inside the door's engine",
  "lib/picture-ai.ts": "the picture tools, inside the door's engine",
  "lib/translate.ts": "caption translation, inside the door's engines",
  "lib/own-model-chrome.ts": "the browser's own model as tagging's engine (enrich.ts runs it through the door), and its offscreen half",
  // Checks of a connection: they send a built-in sample, never anything the person kept.
  "entrypoints/options/AiSection.tsx": "the Test button sends a built-in sample",
  "entrypoints/options/Setup.tsx": "the first-run check sends a built-in sample",
  "entrypoints/options/TaggingOfferCard.tsx": "the one-tap offer checks the key with a built-in sample",
  "entrypoints/options/SampleEdit.tsx": "the sample edit sends a drawn sample picture",
  "lib/own-model.ts": "the own model's check sends a drawn sample picture, and nothing leaves the device",
};

/** A call that sends something to a model. */
const CALLS = [/\.enrich\(/, /\bengineFor\(/, /\.ask\(/, /generativelanguage\.googleapis\.com\/v1beta\/models/];

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) yield path;
  }
}

describe("one door", () => {
  it("no file calls a provider except the ones that do it through the door, and the connection checks", () => {
    const callers = new Set<string>();
    for (const dir of ["lib", "entrypoints", "ui"]) {
      for (const file of sources(join(ROOT, dir))) {
        const text = readFileSync(file, "utf8");
        if (CALLS.some((c) => c.test(text))) callers.add(relative(ROOT, file));
      }
    }
    expect([...callers].sort()).toEqual(Object.keys(ALLOWED).sort());
  });

  it("the three that carry the person's things go through the door", () => {
    for (const file of ["lib/enrich.ts", "lib/picture-ai.ts", "lib/translate.ts"]) {
      expect(readFileSync(join(ROOT, file), "utf8"), file).toMatch(/\bdoor\(\{/);
    }
  });
});
