/**
 * The test tiers. Each one is a superset of the one before.
 *
 *   pnpm quick     seconds. Unit tests related to what changed, typecheck of
 *                  the touched packages and their dependents. While working.
 *                  --e2e also builds and runs the affected browser checks.
 *   pnpm land      ~1-3 min. Everything `pnpm check` does (typecheck, all unit
 *                  tests, Chrome and Firefox builds) plus the browser
 *                  checks for the areas this branch touches, and the
 *                  5,000-picture speed check when the picker, the library
 *                  or storage changed (SPEED_PATHS). Before fast-forwarding main.
 *                  On a release/* branch itself, every browser check.
 *   pnpm full      ~7 min. `pnpm check`, every browser check, the real-Firefox
 *                  checks when Firefox is installed (a Mac), the speed checks
 *                  at 5,000 pictures and 1,000 imported files (they fail
 *                  over budget), and export + import of 5,000 pictures and
 *                  200 MB of video in flat memory. Daily, and as the last
 *                  land of a feature.
 *   pnpm release   `pnpm full` then the store package, lint and screenshots.
 *
 * "What changed" is this branch since it left origin/main, plus anything not
 * committed yet. --base <ref> compares with something else.
 *
 * `pnpm check` here is always the public edition. Then a typecheck and a
 * Chrome build with lib/extras/fixture.ts in place of the extras, so a hook
 * that changed shape shows at once, and with GONNAKEEPTHIS_EXTRAS set, a
 * typecheck and both builds of that edition too (docs/daily-use.md, Editions).
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { areasFor, changedFiles, defaultBase, lineOf, packagesFor, root } from "./changes";
import { step, summary, type StepResult } from "./step";
import { pickSuites, runSuites } from "../e2e/run";
import { SUITES } from "../e2e/suites";

const [tier = "", ...args] = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const started = Date.now();
const results: StepResult[] = [];
const done = (ok: boolean) => process.exit(ok ? 0 : 1);

/** Browser checks for these files, or none. Prints why. */
function affectedChecks(files: string[]) {
  const hit = areasFor(files);
  const suites = SUITES.filter((s) => hit.checks.has(s.name) || s.areas.some((a) => hit.areas.has(a)));
  if (!suites.length) console.log("\nBrowser checks: none affected.");
  else if (hit.all.length)
    console.log(`\nBrowser checks: all ${suites.length}, because of ${hit.all.slice(0, 3).join(", ")}${hit.all.length > 3 ? ` and ${hit.all.length - 3} more` : ""}.`);
  else console.log(`\nBrowser checks for ${[...hit.areas, ...hit.checks].join(", ")}: ${suites.map((s) => s.name).join(", ")}.`);
  return suites;
}

async function e2e(label: string, suites: typeof SUITES) {
  if (!suites.length) return;
  const t0 = Date.now();
  const runs = await runSuites({ suites });
  results.push({ label, ok: runs.every((r) => r.ok), seconds: (Date.now() - t0) / 1000, output: "" });
}

/** This environment without extras: the public edition. */
function publicEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GONNAKEEPTHIS_EXTRAS;
  return env;
}

/** A folder whose index.ts and manifest.ts are lib/extras/fixture.ts, for GONNAKEEPTHIS_EXTRAS. */
function fixtureExtras(): string {
  const dir = mkdtempSync(join(tmpdir(), "gonnakeepthis-fixture-"));
  const fixture = join(root, "apps/extension/lib/extras/fixture.ts");
  writeFileSync(join(dir, "index.ts"), `export * from ${JSON.stringify(fixture)};\n`);
  writeFileSync(join(dir, "manifest.ts"), `export { manifest as default } from ${JSON.stringify(fixture)};\n`);
  return dir;
}

const EXTENSION = ["--filter", "@gonnakeepthis/extension"];

/**
 * Typecheck, then the given builds, with these extras. Both write the extras
 * into .wxt/tsconfig.json; it is written again without them at the end.
 */
async function checkWith(name: string, env: NodeJS.ProcessEnv, builds: ReadonlyArray<readonly [string, string]>): Promise<boolean> {
  try {
    for (const [label, script] of [["typecheck", "typecheck"] as const, ...builds]) {
      const r = await step(`${label} ${name}`, "pnpm", [...EXTENSION, "run", "--silent", script], { env });
      results.push(r);
      if (!r.ok) return false;
    }
    return true;
  } finally {
    await step("wxt prepare", "pnpm", [...EXTENSION, "exec", "wxt", "prepare"], { quiet: true, env: publicEnv() });
  }
}

async function check(): Promise<boolean> {
  // `pnpm check` step by step, stopping at the first failure.
  for (const [label, script] of [
    ["typecheck", "typecheck"],
    ["unit tests", "test"],
    ["build Chrome", "build"],
    ["build Firefox", "build:firefox"],
  ] as const) {
    const r = await step(label, "pnpm", ["run", "--silent", script], { env: publicEnv() });
    results.push(r);
    if (!r.ok) return false;
  }
  // The seam: every hook filled, into a scratch folder nobody loads.
  const dir = fixtureExtras();
  const fixture = { ...publicEnv(), GONNAKEEPTHIS_EXTRAS: dir, GONNAKEEPTHIS_OUT_DIR: ".output/fixture" };
  const seam = await checkWith("(fixture)", fixture, [["build Chrome", "build"]]);
  rmSync(dir, { recursive: true, force: true });
  if (!seam) return false;
  if (process.env.GONNAKEEPTHIS_EXTRAS) {
    const builds = [
      ["build Chrome", "build"],
      ["build Firefox", "build:firefox"],
    ] as const;
    if (!(await checkWith("(extras)", process.env, builds))) return false;
  }
  return true;
}

function warnIfBehindMain() {
  const line = lineOf() ?? "origin/main";
  const remote = line.startsWith("origin/") ? line : `origin/${line}`;
  const exists = (ref: string) => {
    try {
      execFileSync("git", ["rev-parse", "--verify", "--quiet", ref], { cwd: root, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  const tip = exists(remote) ? remote : line;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", tip, "HEAD"], { cwd: root, stdio: "ignore" });
  } catch {
    console.log(`⚠ This branch does not contain ${tip}. Fetch and rebase before landing, or ${tip.replace(/^origin\//, "")} moves under you.`);
  }
}

async function quick() {
  const base = option("--base") ?? defaultBase();
  const files = changedFiles(base);
  if (!files.length) {
    console.log(`Nothing changed since ${base.slice(0, 8)}. (pnpm land runs everything.)`);
    return true;
  }
  console.log(`${files.length} changed file${files.length === 1 ? "" : "s"} since ${base.slice(0, 8)}.`);

  const jobs: Promise<StepResult>[] = [];
  const { names, tools, everything } = packagesFor(files);
  if (names.length) {
    const filters = names.flatMap((n) => ["--filter", n]);
    console.log(`Typecheck: ${everything ? "every package" : names.map((n) => n.replace("@gonnakeepthis/", "")).join(", ")}`);
    jobs.push(step("typecheck", "pnpm", [...filters, "--no-sort", "--workspace-concurrency=8", "typecheck"], { quiet: true }));
  }
  if (tools) jobs.push(step("typecheck tools", "pnpm", ["exec", "tsc", "-p", "tools"], { quiet: true }));

  const sources = files.filter((f) => /^(apps|packages)\/.*\.tsx?$/.test(f));
  const wholeSuite = files.some((f) => /^(vitest\.config\.ts|package\.json|pnpm-lock\.yaml)$/.test(f));
  if (wholeSuite) jobs.push(step("unit tests (all)", "pnpm", ["exec", "vitest", "run"], { quiet: true }));
  else if (sources.length) jobs.push(step("unit tests (related)", "pnpm", ["exec", "vitest", "related", "--run", "--passWithNoTests", ...sources], { quiet: true }));

  results.push(...(await Promise.all(jobs)));
  if (!results.every((r) => r.ok) || !flag("--e2e")) return results.every((r) => r.ok);

  const suites = affectedChecks(files);
  if (!suites.length) return true;
  const build = await step("build Chrome", "pnpm", ["run", "--silent", "build"], { quiet: true });
  results.push(build);
  if (build.ok) await e2e("browser checks", suites);
  return results.every((r) => r.ok);
}

/**
 * Code on the paths a person waits on with a big library: a change here also
 * runs the 5,000-picture speed check in `pnpm land` (~2 min more).
 */
const SPEED_PATHS = [
  /^apps\/extension\/lib\/picker\//,
  /^apps\/extension\/entrypoints\/background\.ts$/,
  /^apps\/extension\/entrypoints\/library\/App\.tsx$/,
  /^apps\/extension\/ui\/Finder\.tsx$/,
  /^packages\/storage-local\/src\/local-storage\.ts$/,
  /^packages\/library\/src\/search\.ts$/,
  /^packages\/core\/src\/(migrate|capture)\.ts$/,
];

async function land() {
  warnIfBehindMain();
  const files = changedFiles(option("--base") ?? defaultBase());
  if (!(await check())) return false;
  // On a release line itself nothing differs from the line, so "affected" would be none: a line lands with every check.
  const onLine = /^release\//.test(execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, encoding: "utf8" }).trim());
  if (onLine && !flag("--all")) console.log("\nOn a release line: every browser check.");
  await e2e("browser checks", flag("--all") || onLine ? SUITES : affectedChecks(files));
  if (files.some((f) => SPEED_PATHS.some((p) => p.test(f))))
    results.push(await step("speed at 5,000 pictures", "pnpm", ["run", "--silent", "perf:scale", "5000", "--runs", "3"]));
  return results.every((r) => r.ok);
}

async function full() {
  warnIfBehindMain();
  if (!(await check())) return false;
  await e2e("browser checks (all)", pickSuites([]));
  const firefox = process.env.FIREFOX ?? "/Applications/Firefox.app/Contents/MacOS/firefox";
  if (existsSync(firefox)) results.push(await step("real Firefox checks", "pnpm", ["run", "--silent", "e2e:firefox"]));
  else console.log("\nReal Firefox checks skipped: no Firefox here (they run on a Mac).");
  results.push(await step("speed at 5,000 pictures", "pnpm", ["run", "--silent", "perf:scale", "5000", "--runs", "5"]));
  results.push(await step("importing 1,000 files", "pnpm", ["run", "--silent", "perf:import", "1000"]));
  results.push(await step("export and import at 5,000 pictures", "pnpm", ["run", "--silent", "perf:export", "5000"]));
  return results.every((r) => r.ok);
}

async function release() {
  if (!(await full())) return false;
  for (const [label, script] of [
    ["store package + lint", "package"],
    ["store screenshots", "store:screenshots"],
  ] as const) {
    const r = await step(label, "pnpm", ["run", "--silent", script]);
    results.push(r);
    if (!r.ok) return false;
  }
  console.log("\nStill by hand: a gentle live Reddit smoke on a Mac (see docs/daily-use.md).");
  return true;
}

const tiers: Record<string, () => Promise<boolean>> = { quick, land, full, release };
const run = tiers[tier];
if (!run) {
  console.error(`Usage: tsx tools/tiers/tier.ts <${Object.keys(tiers).join("|")}> [--base <ref>] [--e2e] [--all]`);
  process.exit(2);
}
const ok = await run();
done(summary(`pnpm ${tier}`, results, started) && ok);
