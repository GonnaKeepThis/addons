import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Content scripts run inside web pages. A build's extras (#gk-extras) are
 * for the add-on's own pages and its worker: nothing of theirs may load in
 * a page someone visits, where it would also be bundled into every content
 * script. So no content script may reach #gk-extras through its imports,
 * however deep. Type-only imports don't count: they leave nothing behind.
 */
const EXTENSION = resolve(import.meta.dirname, "..", "..");
const ROOT = resolve(EXTENSION, "..", "..");
const EXTRAS = "#gk-extras";

/** Every value import of a source: static, dynamic and re-exports; `import type` and `export type` left out. */
export function valueImports(source: string): string[] {
  const out: string[] = [];
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const m of code.matchAll(/\b(import|export)\s+(type\s+)?([^"';]*?)\s*from\s*["']([^"']+)["']/g)) if (!m[2]) out.push(m[4]!);
  for (const m of code.matchAll(/\bimport\s*["']([^"']+)["']/g)) out.push(m[1]!);
  for (const m of code.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  return out;
}

/** The workspace packages by name, with their exports (packages/*). */
function workspace(): Map<string, { dir: string; exports: Record<string, string> }> {
  const out = new Map<string, { dir: string; exports: Record<string, string> }>();
  for (const name of readdirSync(join(ROOT, "packages"))) {
    const file = join(ROOT, "packages", name, "package.json");
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8")) as { name: string; exports?: Record<string, string> };
    out.set(pkg.name, { dir: join(ROOT, "packages", name), exports: pkg.exports ?? {} });
  }
  return out;
}

const asFile = (base: string): string | undefined => {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
};

/** The file an import names, or undefined for a package outside the workspace (and anything not code). */
function resolveImport(from: string, spec: string, packages: ReturnType<typeof workspace>): string | undefined {
  if (spec.startsWith(".")) return asFile(resolve(dirname(from), spec));
  if (spec.startsWith("@/")) return asFile(join(EXTENSION, spec.slice(2)));
  const m = /^(@gonnakeepthis\/[^/]+)(\/.*)?$/.exec(spec);
  const pkg = m && packages.get(m[1]!);
  if (!pkg) return undefined;
  const target = pkg.exports[m![2] ? `.${m![2]}` : "."];
  return target ? asFile(join(pkg.dir, target)) : undefined;
}

/** The import chain from `entry` to #gk-extras, or undefined when none reaches it. */
export function chainToExtras(entry: string, read: (file: string) => string = (f) => readFileSync(f, "utf8")): string[] | undefined {
  const packages = workspace();
  const seen = new Set<string>([entry]);
  const queue: Array<{ file: string; path: string[] }> = [{ file: entry, path: [entry] }];
  while (queue.length) {
    const { file, path } = queue.shift()!;
    if (!/\.(ts|tsx)$/.test(file)) continue;
    for (const spec of valueImports(read(file))) {
      if (spec === EXTRAS) return [...path, EXTRAS];
      const next = resolveImport(file, spec, packages);
      if (!next || seen.has(next)) continue;
      seen.add(next);
      queue.push({ file: next, path: [...path, next] });
    }
  }
  return undefined;
}

function contentScripts(): string[] {
  const dir = join(EXTENSION, "entrypoints");
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (/\.content\.tsx?$/.test(name)) out.push(join(dir, name));
    else if (/\.content$/.test(name) && statSync(join(dir, name)).isDirectory()) {
      const index = asFile(join(dir, name, "index"));
      if (index) out.push(index);
    }
  }
  return out;
}

describe("content scripts", () => {
  it("never load a build's extras", () => {
    const scripts = contentScripts();
    expect(scripts.length).toBeGreaterThan(3);
    const reached = scripts
      .map((s) => chainToExtras(s))
      .filter((c): c is string[] => !!c)
      .map((c) => c.map((f) => (f === EXTRAS ? f : relative(EXTENSION, f))).join(" → "));
    expect(reached).toEqual([]);
  });

  it("follows value imports through files and packages, and leaves type-only ones out", () => {
    expect(valueImports('import { a } from "./a";\nimport type { B } from "./b";\nexport { c } from "./c";\nexport type { D } from "./d";\nimport "./e";\nawait import("./f");')).toEqual([
      "./a",
      "./c",
      "./e",
      "./f",
    ]);
    // A script that imports a module which loads the extras, two steps away.
    const script = join(EXTENSION, "x.content.ts");
    const read = (f: string) => (f === script ? 'import { shelfHref } from "./entrypoints/maker/href";' : readFileSync(f, "utf8"));
    expect(chainToExtras(script, read)?.map((f) => (f === EXTRAS ? f : relative(EXTENSION, f)))).toEqual([
      "x.content.ts",
      "entrypoints/maker/href.ts",
      "entrypoints/library/shelf.ts",
      EXTRAS,
    ]);
  });
});
