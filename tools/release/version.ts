/**
 * Gives the add-on the version for the next store upload of its release line:
 * `<major>.<minor>.0` first, then the next patch above the line's uploads
 * (the `v<version>` tags; tools/release/versions.ts), written into
 * apps/extension/package.json. Commit it on the release line before
 * `pnpm package`, so the sources zip rebuilds the same version.
 *
 *   git fetch --tags && pnpm release:version
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nextStoreVersion, uploadedVersions } from "./versions";

const root = join(import.meta.dirname, "../..");
const file = join(root, "apps/extension/package.json");
const text = readFileSync(file, "utf8");
const was = (JSON.parse(text) as { version: string }).version;
const next = nextStoreVersion(was, uploadedVersions(root));
if (next === was) {
  console.log(`apps/extension/package.json: ${was} is already the next upload's version.`);
  process.exit(0);
}
const changed = text.replace(`"version": "${was}"`, `"version": "${next}"`);
if (changed === text) {
  console.error(`Could not find "version": "${was}" in ${file} to change.`);
  process.exit(1);
}
writeFileSync(file, changed);
console.log(`apps/extension/package.json: ${was} -> ${next}`);
