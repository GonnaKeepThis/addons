/**
 * A Firefox build you can install for good: signed by addons.mozilla.org as
 * an unlisted add-on (nothing is published, no listing, no review queue for
 * people; the automatic checks take a few minutes). A signed file installs in
 * normal Firefox, survives restarts, and a newer one installs over it with
 * the library kept.
 *
 *   WEB_EXT_API_KEY=user:123:456 WEB_EXT_API_SECRET=... pnpm sign:firefox
 *
 * The key pair comes from https://addons.mozilla.org/developers/addon/api/key/
 * (your Mozilla developer account). Keep it out of the repo.
 *
 * AMO takes each version once and store uploads count plainly (0.1.0,
 * 0.1.1, ...), so a signed build never takes an upload's number: it gets the
 * last upload's version (the `v<version>` tags, or 0.0.0 before the first)
 * with the hours since 2026 as a fourth part (0.1.0.8500), above that upload
 * and below the next (tools/release/versions.ts, docs/release.md).
 *
 * The public edition is signed from a release line only (a release/* branch,
 * docs/release.md): that build carries the store's Firefox id, and the one
 * signed is the one lived with. GONNAKEEPTHIS_SIGN_ANYWHERE=1 signs from any
 * branch. A build with extras (GONNAKEEPTHIS_EXTRAS) carries ids of its own
 * and is signed from anywhere.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { buildRoot, builtExtension } from "../ext-dir";
import { dailyVersion, lineOfBranch, signedVersions, uploadedVersions } from "../release/versions";

const root = join(import.meta.dirname, "../..");
const signedDir = join(buildRoot(), "signed");
const shown = relative(root, signedDir);

if (!process.env.WEB_EXT_API_KEY || !process.env.WEB_EXT_API_SECRET) {
  console.error("Set WEB_EXT_API_KEY and WEB_EXT_API_SECRET (from https://addons.mozilla.org/developers/addon/api/key/).");
  process.exit(1);
}

const base = (JSON.parse(readFileSync(join(root, "apps/extension/package.json"), "utf8")) as { version: string }).version;
const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const line = lineOfBranch(branch);
if (line && process.env.GONNAKEEPTHIS_EXTRAS) {
  console.error(`GONNAKEEPTHIS_EXTRAS is set, on the release line ${branch}: a line signs the public store edition only. Unset it for this shell.`);
  process.exit(1);
}
if (line && !base.startsWith(`${line}.`)) {
  console.error(`apps/extension/package.json says ${base}, but this is ${branch}: set it to ${line}.0 on the line first (docs/release.md).`);
  process.exit(1);
}
if (!process.env.GONNAKEEPTHIS_EXTRAS && process.env.GONNAKEEPTHIS_SIGN_ANYWHERE !== "1") {
  if (!line) {
    console.error(
      `This is ${branch}, not a release line. The public edition is signed from release/* only, where it holds still (docs/release.md).\nGONNAKEEPTHIS_SIGN_ANYWHERE=1 signs from here anyway.`,
    );
    process.exit(1);
  }
}

const version = dailyVersion(uploadedVersions(root), signedVersions(signedDir));
console.log(`Building Firefox ${version}…`);

const run = (cmd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(cmd, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });

// The public edition is signed as the store edition, the build a stranger gets; one with extras as it is.
const edition = process.env.GONNAKEEPTHIS_EXTRAS ? { GONNAKEEPTHIS_INSTALLED: "1" } : { GONNAKEEPTHIS_STORE: "1" };
run("pnpm", ["--filter", "@gonnakeepthis/extension", "build:firefox"], { GONNAKEEPTHIS_VERSION: version, ...edition });
run("pnpm", [
  "exec",
  "web-ext",
  "sign",
  "--channel=unlisted",
  `--source-dir=${builtExtension("firefox", { installed: true })}`,
  `--artifacts-dir=${signedDir}`,
]);

const signed = readdirSync(signedDir).filter((f) => f.endsWith(".xpi") && f.includes(version));
console.log(
  signed.length
    ? `\nSigned: ${shown}/${signed[0]}\nInstall it from Add-ons and themes > gear menu > Install Add-on From File.`
    : `\nSigning finished, but no file for this version showed up in ${shown}.`,
);
