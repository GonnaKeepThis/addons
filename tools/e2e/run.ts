/**
 * Runs browser checks side by side and reports one line each.
 *
 *   pnpm e2e                     every check
 *   pnpm e2e picker sync         these checks
 *   pnpm e2e --area sync         the checks covering an area (see suites.ts)
 *   pnpm e2e -j 2                at most 2 browsers at once (default: one per core, 2 to 6)
 *
 * Each check is its own process with its own browser and profile, so they
 * can't step on each other. The slowest checks (from the last run's times)
 * start first, so the run ends sooner. A failing check's output is printed at the end;
 * every check's full output is in tools/e2e/out/logs/<name>.log. Each check's
 * temp files (browser profiles, downloads) are removed when it ends.
 * With GONNAKEEPTHIS_EXTRAS set, the checks the extras bring are listed too (suites.ts).
 *
 * Needs a Chrome build: `pnpm build` first (pnpm land and pnpm nightly do it).
 * The build is the one tools/ext-dir.ts finds; each check finds it the same way.
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { builtExtension } from "../ext-dir";
import { ALL_AREAS, runnable, SUITES, type Area, type Suite } from "./suites";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");

export interface RunResult {
  name: string;
  ok: boolean;
  seconds: number;
  log: string;
}

export function defaultJobs(): number {
  // The checks mostly wait on pages, so one per core is fine.
  return Math.max(2, Math.min(6, availableParallelism()));
}

export interface RunOptions {
  suites: Suite[];
  /** The folder holding the checks' scripts (<name>.ts); their logs and times go to out/ in it. Default: this folder. */
  dir?: string;
  /** At most this many at once. */
  jobs?: number;
}

/** Runs the given checks, at most `jobs` at once, printing a line as each one ends. */
export async function runSuites({ suites: all, dir = here, jobs = defaultJobs() }: RunOptions): Promise<RunResult[]> {
  // A check about a parked feature needs a build that brings it back (pnpm e2e:parked).
  const suites = all.filter(runnable);
  const parked = all.filter((s) => !runnable(s) && !s.extras);
  if (parked.length) console.log(`e2e: parked, not run here: ${parked.map((s) => s.name).join(", ")} (pnpm e2e:parked runs them)`);
  const extra = all.filter((s) => !runnable(s) && s.extras);
  if (extra.length) console.log(`e2e: need a build with extras, not run here: ${extra.map((s) => s.name).join(", ")}`);
  const chrome = builtExtension("chrome");
  if (!existsSync(join(chrome, "manifest.json"))) throw new Error(`No Chrome build in ${chrome}. Run pnpm build first.`);
  const logs = join(dir, "out/logs");
  mkdirSync(logs, { recursive: true });
  const timingsFile = join(dir, "out/timings.json");
  let timings: Record<string, number> = {};
  try {
    timings = JSON.parse(readFileSync(timingsFile, "utf8"));
  } catch {
    // First run: list order.
  }
  const queue = [...suites].sort((a, b) => (timings[b.name] ?? 0) - (timings[a.name] ?? 0));
  const results: RunResult[] = [];
  const width = Math.max(...suites.map((s) => s.name.length));
  const started = Date.now();
  console.log(`e2e: ${suites.length} check${suites.length === 1 ? "" : "s"}, ${jobs} at a time`);

  const one = (suite: Suite) =>
    new Promise<RunResult>((done) => {
      const log = join(logs, `${suite.name}.log`);
      const out = createWriteStream(log);
      const t0 = Date.now();
      // Every profile, download folder and scratch file the check makes lands in a temp folder of its own,
      // removed when it ends (GONNAKEEPTHIS_KEEP_TMP=1 keeps them for a look).
      const scratch = mkdtempSync(join(tmpdir(), `gonnakeepthis-run-${suite.name}-`));
      const child = spawn(process.execPath, ["--import", "tsx", "--import", join(here, "no-reddit.ts"), join(suite.dir ?? dir, `${suite.name}.ts`)], {
        cwd: root,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, FORCE_COLOR: "0", TMPDIR: scratch, TMP: scratch, TEMP: scratch },
        // Its own process group, so its browsers go with it when it is stopped.
        detached: true,
      });
      const killGroup = () => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          // Gone already.
        }
      };
      child.stdout.pipe(out, { end: false });
      child.stderr.pipe(out, { end: false });
      // A check that hangs fails instead of holding the run.
      const timer = setTimeout(killGroup, 5 * 60_000);
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        // Whatever the check left running (a browser it never closed) goes before its folder does.
        killGroup();
        if (process.env.GONNAKEEPTHIS_KEEP_TMP !== "1") {
          try {
            rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
          } catch (e) {
            out.write(`\n[run] could not remove ${scratch}: ${e instanceof Error ? e.message : String(e)}\n`);
          }
        }
        if (signal) out.write(`\n[run] killed by ${signal} (5 minute limit)\n`);
        out.end(() => {
          const seconds = (Date.now() - t0) / 1000;
          const ok = code === 0;
          console.log(`  ${ok ? "ok  " : "FAIL"} ${suite.name.padEnd(width)} ${seconds.toFixed(1).padStart(5)} s`);
          done({ name: suite.name, ok, seconds, log });
        });
      });
    });

  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      for (let s = queue.shift(); s; s = queue.shift()) results.push(await one(s));
    }),
  );

  for (const r of results) timings[r.name] = Math.round(r.seconds * 10) / 10;
  writeFileSync(timingsFile, JSON.stringify(timings, null, 2));

  const failed = results.filter((r) => !r.ok);
  for (const r of failed) {
    const text = readFileSync(r.log, "utf8").trimEnd().split("\n");
    console.log(`\n---- ${r.name} (last 40 lines of ${relative(root, r.log)}) ----`);
    console.log(text.slice(-40).join("\n"));
  }
  const total = ((Date.now() - started) / 1000).toFixed(0);
  console.log(
    failed.length
      ? `\ne2e: ${failed.length} of ${results.length} failed (${failed.map((r) => r.name).join(", ")}) in ${total} s`
      : `\ne2e: all ${results.length} passed in ${total} s`,
  );
  return results;
}

/**
 * Picks checks from command-line words: names and --area X; none means all.
 * --parked: the checks about parked features, and the ones that check them
 * as hidden (control-center, picker, link-code), for `pnpm e2e:parked`.
 */
export function pickSuites(args: string[]): Suite[] {
  const names = new Set<string>();
  const areas = new Set<Area>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--area") {
      const area = args[++i] as Area;
      if (!ALL_AREAS.includes(area)) throw new Error(`Unknown area "${area}". Areas: ${ALL_AREAS.join(", ")}`);
      areas.add(area);
    } else if (a === "-j" || a === "--jobs") i++;
    else if (!a.startsWith("-")) {
      if (!SUITES.some((s) => s.name === a)) throw new Error(`Unknown check "${a}". Checks: ${SUITES.map((s) => s.name).join(", ")}`);
      names.add(a);
    }
  }
  if (args.includes("--parked")) for (const s of SUITES) if (s.parked || ["control-center", "picker", "link-code"].includes(s.name)) names.add(s.name);
  if (!names.size && !areas.size) return SUITES;
  return SUITES.filter((s) => names.has(s.name) || s.areas.some((x) => areas.has(x)));
}

export function jobsFrom(args: string[]): number | undefined {
  const i = args.findIndex((a) => a === "-j" || a === "--jobs");
  const n = i >= 0 ? Number(args[i + 1]) : NaN;
  return n > 0 ? n : undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  try {
    const jobs = jobsFrom(args);
    const results = await runSuites({ suites: pickSuites(args), ...(jobs ? { jobs } : {}) });
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(2);
  }
}
