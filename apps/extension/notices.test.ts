import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { licenceAllowed, noticesText, packageRootOf, readPackage } from "./notices";

describe("third-party notices", () => {
  it("finds the package a bundled file belongs to, scoped or not, and none for the project's own files", () => {
    const nm = `${sep}r${sep}node_modules${sep}.pnpm${sep}x@1${sep}node_modules${sep}`;
    expect(packageRootOf(`${nm}react${sep}index.js`)).toBe(`${nm}react`);
    expect(packageRootOf(`\0${nm}@fontsource${sep}anton${sep}400.css?inline`)).toBe(`${nm}@fontsource${sep}anton`);
    expect(packageRootOf(`${sep}r${sep}packages${sep}core${sep}src${sep}a.ts`)).toBeUndefined();
  });

  it("lets permissive and font licences through, and stops copyleft or none", () => {
    for (const ok of ["MIT", "Apache-2.0", "OFL-1.1", "(MIT OR GPL-3.0)", "MIT AND ISC"]) expect(licenceAllowed(ok)).toBe(true);
    for (const no of ["GPL-3.0", "LGPL-2.1", "UNKNOWN", "MIT AND GPL-2.0", "SEE LICENSE IN x"]) expect(licenceAllowed(no)).toBe(false);
  });

  it("carries each package's own licence and notice files word for word, in name order", () => {
    const dir = mkdtempSync(join(tmpdir(), "notices-"));
    const make = (name: string, files: Record<string, string>) => {
      const root = join(dir, name);
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, "package.json"), JSON.stringify({ name, version: "1.0.0", license: "Apache-2.0" }));
      for (const [f, t] of Object.entries(files)) writeFileSync(join(root, f), t);
      return readPackage(root);
    };
    const b = make("b-lib", { LICENSE: "Apache text\r\n", NOTICE: "b-lib, Copyright 2020 B", "index.js": "x" });
    const a = make("a-lib", {});
    const text = noticesText([b, a]);
    expect(text.indexOf("- a-lib")).toBeLessThan(text.indexOf("- b-lib"));
    expect(text).toContain("--- NOTICE ---\n\nb-lib, Copyright 2020 B");
    expect(text).toContain("Apache text\n");
    expect(text).not.toContain("index.js");
    expect(text).toContain("carries no licence file; its package.json declares Apache-2.0");
    expect(noticesText([a, b])).toBe(text);
  });
});
