import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { misleadingIndent } from "./misleading-indent";

const root = join(__dirname, "..", "..");
const lines = (src: string) => misleadingIndent("x.ts", src).map((f) => f.line);

describe("misleadingIndent", () => {
  it("finds a second statement indented under a brace-less if", () => {
    expect(lines("if (a)\n  one();\n  two();\nthree();\n")).toEqual([3]);
  });

  it("finds it after a brace-less else and a brace-less loop", () => {
    expect(lines("if (a) x();\nelse\n  one();\n  two();\n")).toEqual([4]);
    expect(lines("for (const v of vs)\n  one(v);\n  two();\n")).toEqual([3]);
    expect(lines("if (a)\n  for (;;)\n    one();\n    two();\n")).toEqual([4]);
  });

  it("leaves braces, one-line ifs and the next statement at the if's own depth alone", () => {
    expect(lines("if (a) {\n  one();\n  two();\n}\n")).toEqual([]);
    expect(lines("if (a) one();\ntwo();\n")).toEqual([]);
    expect(lines("if (a)\n  one();\ntwo();\n")).toEqual([]);
    expect(lines("if (a)\n  one();\nelse if (b)\n  two();\nthree();\n")).toEqual([]);
    expect(lines("function f() {\n  if (a)\n    return 1;\n  return 2;\n}\n")).toEqual([]);
  });

  it("finds nothing in the repository", () => {
    const files = execFileSync("git", ["ls-files", "*.ts", "*.tsx"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
    const found = files.flatMap((f) => misleadingIndent(f, readFileSync(join(root, f), "utf8")));
    expect(found.map((f) => `${f.file}:${f.line}  ${f.text}`)).toEqual([]);
  });
});
