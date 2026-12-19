/**
 * The store release notes for this version: the section of CHANGELOG.md for
 * the package's release line (`## 0.4`), as plain text both stores take.
 *
 *   pnpm store:notes
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dirname, "../..");

/** The section of a changelog for a version's line (its first two parts), without its heading; undefined when there is none. */
export function notesFor(changelog: string, version: string): string | undefined {
  const line = version.split(".").slice(0, 2).join(".");
  const sections = changelog.split(/^## /m).slice(1);
  const section = sections.find((s) => s.startsWith(`${line} `) || s.startsWith(`${line}\n`));
  if (!section) return undefined;
  return section.slice(section.indexOf("\n") + 1).trim();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const version = (JSON.parse(readFileSync(join(repo, "apps/extension/package.json"), "utf8")) as { version: string }).version;
  const notes = notesFor(readFileSync(join(repo, "CHANGELOG.md"), "utf8"), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no section for ${version.split(".").slice(0, 2).join(".")}: add one (## ${version.split(".").slice(0, 2).join(".")}) before a store upload.`);
    process.exit(1);
  }
  console.log(notes);
}
