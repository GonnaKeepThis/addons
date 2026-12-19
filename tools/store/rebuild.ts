/**
 * Rebuilds the Firefox store package from the sources zip, the way an AMO
 * reviewer does (store/amo-reviewer-notes.md), and fails unless every file
 * comes out byte for byte the same as the Firefox zip `pnpm package` made.
 *
 * First checks the zip holds only files git tracks (no screenshots or logs
 * a browser check left behind). Then unpacks apps/extension/.output/public/installed/gonnakeepthis-<version>-sources.zip
 * into a scratch folder, runs `pnpm install --frozen-lockfile` (offline when
 * the store on this machine has everything) and `GONNAKEEPTHIS_STORE=1 pnpm
 * build:firefox` there, then compares. `pnpm package` runs it after the
 * store check.
 *
 *   tsx tools/store/rebuild.ts [--keep]
 *
 * --keep leaves the scratch folder; a failed run always leaves it.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { buildRoot } from "../ext-dir";

const root = join(import.meta.dirname, "../..");
const version = (JSON.parse(readFileSync(join(root, "apps/extension/package.json"), "utf8")) as { version: string }).version;
const installed = buildRoot({ installed: true });
const zip = join(installed, `gonnakeepthis-${version}-sources.zip`);
if (!existsSync(zip)) {
  console.error(`No ${relative(root, zip)}. Run pnpm package first.`);
  process.exit(1);
}

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}
const tree = (dir: string) => new Map([...files(dir)].map((f) => [relative(dir, f), readFileSync(f)]));

// Only what the repository tracks goes to a reviewer: never a check's screenshots, logs or local paths.
const tracked = new Set(execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean));
const shipped = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter((f) => f && !f.endsWith("/"));
// And as committed: a tracked file edited since would ship in the zip and rebuild the same, but match no commit.
const edited = new Set(
  execFileSync("git", ["status", "--porcelain", "-z", "--untracked-files=no"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .map((l) => l.slice(3)),
);
const untracked = shipped.filter((f) => !tracked.has(f) || edited.has(f));
if (untracked.length) {
  console.error(`The sources zip carries ${untracked.length} file(s) git does not track or that differ from the commit; commit them, or add their folder to zip.excludeSources in apps/extension/wxt.config.ts:\n${untracked.slice(0, 20).map((f) => `  ✗ ${f}`).join("\n")}`);
  process.exit(1);
}
const scratch = mkdtempSync(join(tmpdir(), "gonnakeepthis-sources-"));
let ok = false;
try {
  execFileSync("unzip", ["-q", zip, "-d", join(scratch, "src")], { stdio: "inherit" });
  // What was uploaded: the Firefox zip itself, not the folder it was made from.
  const firefoxZip = join(installed, `gonnakeepthis-${version}-firefox.zip`);
  execFileSync("unzip", ["-q", firefoxZip, "-d", join(scratch, "uploaded")], { stdio: "inherit" });
  // Only what a reviewer has: no GONNAKEEPTHIS_* from this shell but the store switch.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GONNAKEEPTHIS_")));
  const run = (args: string[], extra: Record<string, string> = {}) =>
    execFileSync("pnpm", args, { cwd: join(scratch, "src"), stdio: ["ignore", "ignore", "inherit"], env: { ...env, ...extra } });
  console.log(`Rebuilding ${relative(root, zip)} in ${scratch}…`);
  try {
    run(["install", "--frozen-lockfile", "--offline"]);
  } catch {
    console.log("Not everything is in this machine's pnpm store; installing from the network.");
    run(["install", "--frozen-lockfile"]);
  }
  run(["build:firefox"], { GONNAKEEPTHIS_STORE: "1" });

  const ours = tree(join(scratch, "uploaded"));
  const theirs = tree(join(scratch, "src/apps/extension/.output/public/installed/firefox-mv2"));
  const problems: string[] = [];
  for (const [name, bytes] of ours) {
    const other = theirs.get(name);
    if (!other) problems.push(`${name} is missing from the rebuild`);
    else if (!bytes.equals(other)) problems.push(`${name} differs`);
  }
  for (const name of theirs.keys()) if (!ours.has(name)) problems.push(`${name} is only in the rebuild`);
  if (problems.length) {
    console.error(`The sources zip does not rebuild the Firefox package:\n${problems.map((p) => `  ✗ ${p}`).join("\n")}`);
  } else {
    console.log(`The sources zip rebuilds the uploaded Firefox package exactly (${ours.size} files).`);
    ok = true;
  }
} finally {
  if (ok && !process.argv.includes("--keep")) rmSync(scratch, { recursive: true, force: true });
  else console.log(`The rebuild is in ${scratch}.`);
}
if (!ok) process.exit(1);
