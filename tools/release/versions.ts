/**
 * Version numbers for builds that leave the machine (docs/release.md).
 *
 * Store uploads count plainly: a release line's first upload is its own
 * `<major>.<minor>.0`, each later one the next patch (0.1.0, 0.1.1, ...).
 * Every upload is tagged `v<version>`, so the tags say what
 * the stores already have.
 *
 * Builds signed for daily use carry the store's Firefox id too (one library
 * from the daily build to the store's), so they must never take a number an
 * upload will need. They sit between uploads: the last upload's version with
 * the hours since 2026 as a fourth part (0.1.0.8500), above that upload and
 * below the next patch. Before the first upload they count from 0.0.0.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";

const EPOCH = Date.UTC(2026, 0, 1);

/** Hours since the start of 2026, the fourth part of a daily signed build. */
export function hoursSince2026(now = Date.now()): number {
  return Math.floor((now - EPOCH) / 3600e3);
}

/** The highest of some versions, or undefined. */
const highestOf = (versions: readonly string[]): string | undefined => [...versions].sort(compareVersions).at(-1);

/**
 * The version for the next store upload of a line: its `<major>.<minor>.0`
 * until that is uploaded, then one patch above the highest uploaded on it.
 */
export function nextStoreVersion(packageVersion: string, uploaded: readonly string[]): string {
  const [major, minor] = packageVersion.split(".");
  if (major === undefined || minor === undefined || !/^\d+$/.test(major) || !/^\d+$/.test(minor)) throw new Error(`${packageVersion} is not a version`);
  const line = `${major}.${minor}`;
  const highest = highestOf(uploaded.filter((v) => isThreePart(v) && v.startsWith(`${line}.`)));
  return highest ? `${line}.${Number(highest.split(".")[2]) + 1}` : `${line}.0`;
}

/**
 * The version for a build signed for daily use: the last upload (or 0.0.0)
 * with the hour as a fourth part, one above any already signed on it, so it
 * is never repeated and never reaches the next upload's number.
 */
export function dailyVersion(uploaded: readonly string[], signed: readonly string[], now = Date.now()): string {
  const base = highestOf(uploaded.filter(isThreePart)) ?? "0.0.0";
  const hour = `${base}.${hoursSince2026(now)}`;
  const same = highestOf(signed.filter((v) => v.split(".").length === 4 && v.startsWith(`${base}.`)));
  const next = same && compareVersions(same, hour) >= 0 ? `${base}.${Number(same.split(".")[3]) + 1}` : hour;
  if (Number(next.split(".")[3]) > 65535) throw new Error(`${next}: Chrome takes at most 65535 in a part. Time for a new numbering.`);
  return next;
}

/** The versions the stores already have: the repository's `v<version>` tags (fetch tags first). */
export function uploadedVersions(cwd: string): string[] {
  try {
    return execFileSync("git", ["tag", "-l", "v*"], { cwd, encoding: "utf8" })
      .split(/\s+/)
      .map((t) => t.replace(/^v/, ""))
      .filter(isThreePart);
  } catch {
    return [];
  }
}

/** The release line a branch name stands for: release/0.3 gives "0.3". */
export function lineOfBranch(branch: string): string | undefined {
  return /^release\/(\d+\.\d+)$/.exec(branch)?.[1];
}

/** Three whole numbers, dot-separated, no leading zeros: what both stores take without surprises. */
export function isThreePart(version: string): boolean {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version);
}

/** Compares dot-separated versions part by part (a missing part counts as 0). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The versions of the signed files in a folder (web-ext names them <slug>-<version>.xpi). */
export function signedVersions(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => /-(\d+(?:\.\d+)*)\.xpi$/.exec(f)?.[1])
    .filter((v): v is string => !!v);
}
