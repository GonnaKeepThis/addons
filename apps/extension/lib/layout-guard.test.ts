import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Firefox lets rows of aspect-ratio boxes with overflow hidden shrink to fit
 * a height-limited scroller, so tiles overlap like a fanned deck (the sidebar
 * once, the on-page picker later). Chromium never shows it, so the e2e lists
 * check can't catch it there: this keeps the pattern out of the styles. Square
 * a tile by padding instead, or mark a rule that sits in no scroller with a
 * comment saying "not in a scroller".
 */
const FILES = [
  "../ui/finder.css",
  "../ui/base.css",
  "../ui/recently-removed.css",
  "./picker/overlay.ts",
  "../entrypoints/library/style.css",
  "../entrypoints/options/style.css",
  "../entrypoints/welcome/style.css",
  "../entrypoints/maker/style.css",
  "../entrypoints/popup/style.css",
  "../entrypoints/sidepanel/style.css",
];

describe("layout guard", () => {
  it("no aspect-ratio box with overflow hidden in a list", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      let text: string;
      try {
        text = readFileSync(new URL(file, import.meta.url), "utf8");
      } catch {
        continue;
      }
      // Each rule with the comment just before it.
      for (const m of text.matchAll(/(\/\*[^]*?\*\/\s*)?([^{}]+)\{([^{}]*)\}/g)) {
        const [, comment = "", selector, body] = m;
        if (/aspect-ratio\s*:/.test(body!) && /overflow\s*:\s*hidden/.test(body!) && !/not in a scroller/.test(comment + selector!))
          offenders.push(`${file}: ${selector!.replace(/\/\*[^]*?\*\//g, "").trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
