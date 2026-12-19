/**
 * Third-party notices for what a build ships.
 *
 * Every build of the add-on carries THIRD-PARTY-NOTICES.txt at its root: for
 * each outside package whose code, styles, fonts or data end up in the build,
 * its name, version, licence and the licence and notice files the package
 * itself carries, word for word. Apache-2.0 asks for its NOTICE files to
 * travel with the code, MIT and BSD for the copyright lines, the Open Font
 * Licence for its text beside the fonts.
 *
 * The list comes from the bundler (every module that made it into a chunk,
 * plus the files copied as they are, such as the text reader's), so it
 * follows the code without a hand-kept list. It is written in name order and
 * holds nothing that depends on the machine, so a rebuild from the sources
 * zip gives the same file. The project's own LICENSE, once there is one at
 * the repository's root, goes in as LICENSE.txt.
 *
 * tools/store/verify.ts fails a store build whose notices are missing, or
 * name a licence outside ALLOWED_LICENCES.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
export const OWN_LICENCE_FILE = "LICENSE.txt";

/**
 * Licences a package in a store build may carry: permissive ones and the font
 * licence. Anything else (GPL, LGPL, MPL, no licence at all) stops the store
 * check, so taking such a package in is a decision, not an accident.
 */
export const ALLOWED_LICENCES = new Set([
  "MIT",
  "MIT-0",
  "ISC",
  "0BSD",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "OFL-1.1",
  "Zlib",
  "CC0-1.0",
  "Unlicense",
  "BlueOak-1.0.0",
  // The C libraries compiled into the text reader (licences/compiled-in.json).
  "IJG",
  "libpng-2.0",
  "libtiff",
]);

export interface ThirdParty {
  name: string;
  version: string;
  licence: string;
  homepage?: string | undefined;
  /** The package's own licence and notice files: file name and text. */
  texts: { file: string; text: string }[];
}

/** Whether an SPDX expression is one a store build may ship: every part of an AND, any part of an OR. */
export function licenceAllowed(expression: string): boolean {
  const e = expression.trim().replace(/^\((.*)\)$/, "$1").trim();
  if (/\sOR\s/.test(e)) return e.split(/\s+OR\s+/).some(licenceAllowed);
  if (/\sAND\s/.test(e)) return e.split(/\s+AND\s+/).every(licenceAllowed);
  return ALLOWED_LICENCES.has(e);
}

const NODE_MODULES = `${sep}node_modules${sep}`;

/** The folder of the outside package a file belongs to, or undefined for the project's own files. */
export function packageRootOf(file: string): string | undefined {
  const clean = file.replace(/^\0+/, "").split("?")[0]!;
  const at = clean.lastIndexOf(NODE_MODULES);
  if (at < 0) return undefined;
  const rest = clean.slice(at + NODE_MODULES.length).split(sep);
  const parts = rest[0]?.startsWith("@") ? 2 : 1;
  if (rest.length <= parts) return undefined;
  return clean.slice(0, at + NODE_MODULES.length) + rest.slice(0, parts).join(sep);
}

const TEXT_FILE = /^(licen[cs]e|copying|notice|copyright)([-._].*)?$/i;

/** What one package says about itself, for the notices. */
export function readPackage(root: string): ThirdParty {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    name: string;
    version: string;
    license?: string | { type?: string };
    licenses?: { type?: string }[];
    homepage?: string;
    repository?: string | { url?: string };
  };
  const licence =
    (typeof pkg.license === "string" ? pkg.license : pkg.license?.type) ??
    pkg.licenses
      ?.map((l) => l.type)
      .filter(Boolean)
      .join(" OR ") ??
    "UNKNOWN";
  const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  const texts = readdirSync(root)
    .filter((f) => TEXT_FILE.test(f) && statSync(join(root, f)).isFile())
    .sort()
    .map((file) => ({ file, text: readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n").trimEnd() }));
  return { name: pkg.name, version: pkg.version, licence: licence || "UNKNOWN", homepage: pkg.homepage ?? repo?.replace(/^git\+/, ""), texts };
}

/** The notices file for these packages: a short table first, then each package's own texts. */
export function noticesText(packages: ThirdParty[]): string {
  const sorted = [...packages].sort((a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"));
  const lines = [
    "GonnaKeepThis includes the following third-party software, fonts and data.",
    "Each is used under its own licence, reproduced below as the package carries it.",
    "",
    ...sorted.map((p) => `- ${p.name}${p.version ? ` ${p.version}` : ""} (${p.licence})${p.homepage ? ` ${p.homepage}` : ""}`),
  ];
  for (const p of sorted) {
    lines.push("", "=".repeat(78), `${p.name}${p.version ? ` ${p.version}` : ""}`, `Licence: ${p.licence}`, ...(p.homepage ? [`Source: ${p.homepage}`] : []), "=".repeat(78));
    if (!p.texts.length) lines.push("", `(The package carries no licence file; its package.json declares ${p.licence}.)`);
    for (const t of p.texts) lines.push("", `--- ${t.file} ---`, "", t.text);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Collects the packages a build is made of, across every bundle WXT runs (the
 * pages, the background, each content script), and writes the notices into
 * the output folder when the build is done.
 */
export function createNotices(extraRoots: string[], ownLicence: string, extraTexts: Record<string, string[]> = {}) {
  const roots = new Set<string>(extraRoots);
  return {
    /** A Vite plugin for each of WXT's bundles: notes the package of every module in a chunk and the source of every asset. */
    plugin() {
      return {
        name: "gonnakeepthis-notices",
        generateBundle(_options: unknown, bundle: Record<string, { type: string; modules?: Record<string, unknown>; originalFileNames?: string[] }>) {
          for (const out of Object.values(bundle)) {
            const files = out.type === "chunk" ? Object.keys(out.modules ?? {}) : (out.originalFileNames ?? []);
            for (const f of files) {
              const root = packageRootOf(f);
              if (root && existsSync(join(root, "package.json"))) roots.add(root);
            }
          }
        },
      };
    },
    /** Writes THIRD-PARTY-NOTICES.txt (and LICENSE.txt, when the project has one) into the build. */
    write(outDir: string) {
      const byName = new Map<string, ThirdParty>();
      for (const root of roots) {
        const p = readPackage(root);
        // Files the package keeps elsewhere that the build also ships (the text reader worker's bundled licences).
        for (const file of extraTexts[p.name] ?? []) p.texts.push({ file: relative(root, file), text: readFileSync(file, "utf8").replace(/\r\n/g, "\n").trimEnd() });
        byName.set(`${p.name}@${p.version}`, p);
      }
      writeFileSync(join(outDir, NOTICES_FILE), noticesText([...byName.values(), ...compiledIn()]));
      if (existsSync(ownLicence)) writeFileSync(join(outDir, OWN_LICENCE_FILE), readFileSync(ownLicence));
    },
    /** For tests: the package folders noted so far. */
    roots: () => [...roots],
  };
}

/**
 * What ships without an npm package of its own to carry its licence: the C
 * libraries compiled into the text reader's WebAssembly (tesseract.js-core's
 * .gitmodules), and the English model inside @tesseract.js-data/eng, which is
 * Tesseract's tessdata_best. Their texts and the list (compiled-in.json) live
 * in apps/extension/licences/.
 */
interface CompiledIn {
  name: string;
  licence: string;
  homepage: string;
  /** Its licence text, in the licences folder. */
  file: string;
  note: string;
}

/** The compiled-in entries as notices, read from the licences folder beside this file. */
export function compiledIn(dir = join(import.meta.dirname, "licences")): ThirdParty[] {
  const list = JSON.parse(readFileSync(join(dir, "compiled-in.json"), "utf8")) as CompiledIn[];
  return list.map((c) => ({
    name: c.name,
    version: "",
    licence: c.licence,
    homepage: c.homepage,
    texts: [
      { file: "note", text: c.note },
      { file: c.file, text: readFileSync(join(dir, c.file), "utf8").replace(/\r\n/g, "\n").trimEnd() },
    ],
  }));
}

/** The package folder holding a file resolved from a package (for files copied into the build as they are). */
export function rootOfResolved(file: string): string {
  let dir = dirname(file);
  while (!existsSync(join(dir, "package.json"))) dir = dirname(dir);
  return dir;
}
