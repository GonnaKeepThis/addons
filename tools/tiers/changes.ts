/**
 * What a change touches: the changed files since a base (commits on this
 * branch plus everything not committed yet), the workspace packages to
 * typecheck, and the browser-check areas to run.
 *
 * The path rules below are deliberately cautious: a path no rule knows runs
 * every browser check. When a feature moves or a new folder appears, add a
 * rule so small changes stay quick.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_AREAS, SUITES, type Area } from "../e2e/suites";

export const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/**
 * The line this branch grows from: main, or a release line (release/*,
 * docs/release.md) when the branch left one of those more recently. A fix
 * picked onto release/0.3 then compares with release/0.3, not with a main
 * that has moved on, and is not told to rebase onto main.
 */
export function lineOf(): string | undefined {
  const refs = git("for-each-ref", "--format=%(refname:short)", "refs/remotes/origin/main", "refs/remotes/origin/release/", "refs/heads/main", "refs/heads/release/")
    .split("\n")
    .filter(Boolean);
  // Remote refs first: a local main may be stale.
  refs.sort((a, b) => Number(!a.startsWith("origin/")) - Number(!b.startsWith("origin/")));
  let best: { ref: string; ahead: number } | undefined;
  for (const ref of refs) {
    try {
      const ahead = Number(git("rev-list", "--count", `${git("merge-base", "HEAD", ref)}..HEAD`));
      // On a tie (a line just cut, with nothing of its own yet) the line wins over main.
      const better = !best || ahead < best.ahead || (ahead === best.ahead && /release\//.test(ref) && !/release\//.test(best.ref));
      if (better) best = { ref, ahead };
    } catch {
      // No common history with this one.
    }
  }
  return best?.ref;
}

/** The commit to compare with: where this branch left its line (lineOf). */
export function defaultBase(): string {
  const line = lineOf();
  return line ? git("merge-base", "HEAD", line) : "HEAD";
}

/** Files changed since `base`, committed or not, including new files. Deleted files are left out. */
export function changedFiles(base = defaultBase()): string[] {
  const lines = [
    git("diff", "--name-only", "--diff-filter=d", base),
    git("ls-files", "--others", "--exclude-standard"),
  ].join("\n");
  return [...new Set(lines.split("\n").filter(Boolean))].filter((f) => existsSync(join(root, f))).sort();
}

// ---- browser-check areas ---------------------------------------------------

type Effect = Area[] | "all" | "none";
const NONE: Effect = "none";
const ALL: Effect = "all";

/** First match wins. */
const RULES: Array<[RegExp, Effect]> = [
  // Words, docs, store material and tools that are not the browser checks.
  [/\.md$/, NONE],
  [/^(docs|store)\//, NONE],
  [/^\.github\//, NONE],
  [/^tools\/(store|kym|perf|live|firefox|tiers|release)\//, NONE],
  [/^tools\/(load|order-shots)\.ts$/, NONE],
  [/^tools\/e2e\/(run|suites|firefox)\.ts$/, NONE],
  [/^vitest\.config\.ts$/, NONE],
  // Unit tests run in every tier already.
  [/\.test\.tsx?$/, NONE],
  // A browser check itself: that check (handled in areasFor); shared helpers: all.
  [/^tools\/e2e\//, ALL],

  [/^packages\/(sync|storage-s3)\//, ["sync", "extras"]],
  [/^packages\/ai\//, ["ai"]],
  [/^packages\/gifmaker\//, ["maker"]],
  [/^packages\/adapter-bluesky\//, ["sites"]],
  [/^packages\/adapter-(chat|web)\//, ["picker", "sites"]],
  [/^packages\/adapter-reddit\//, ["keep", "picker"]],
  [/^packages\/library\//, ["library", "extras", "sync"]],
  // Saved libraries of every version and the unit test that opens them: no browser check.
  [/^packages\/compat\//, NONE],

  [/^apps\/extension\/entrypoints\/options\//, ["settings"]],
  [/^apps\/extension\/entrypoints\/library\//, ["library", "maker"]],
  [/^apps\/extension\/entrypoints\/maker\//, ["maker"]],
  [/^apps\/extension\/entrypoints\/(popup|sidepanel)\//, ["picker"]],
  [/^apps\/extension\/entrypoints\/(picker|composer)\.content\.ts$/, ["picker"]],
  [/^apps\/extension\/entrypoints\/(keep|reddit)\.content\.ts$/, ["keep"]],
  [/^apps\/extension\/entrypoints\/bluesky\.content\.ts$/, ["sites"]],
  [/^apps\/extension\/entrypoints\/welcome\//, NONE],
  [/^apps\/extension\/lib\/picker\//, ["picker"]],
  [/^apps\/extension\/lib\/(finder-diary|library-diary|diary|diary-send|activity)\.ts$/, ["diary"]],
  [/^apps\/extension\/lib\/folder-/, ["folder"]],
  [/^apps\/extension\/lib\/(ai-|picture-ai|openrouter|ocr|translate)/, ["ai", "maker"]],
  [/^apps\/extension\/lib\/maker-/, ["maker"]],
  [/^apps\/extension\/lib\/(device|devices|held-deletes|sync-|settings-sync|remote-settings|key-scope|pasted-code|credentials)/, ["sync", "extras", "settings"]],
  [/^apps\/extension\/lib\/extras\//, ["extras"]],
  [/^apps\/extension\/lib\/control-center\.ts$/, ["settings"]],
  [/^apps\/extension\/lib\/(overlay|save-button|keep|kept|gif-sticker)/, ["keep"]],
  [/^apps\/extension\/lib\/(sites|site-labels|page-host)\.ts$/, ["sites", "keep"]],
  // Everything else (core, storage, the worker, shared UI, build config,
  // dependencies) can reach any surface.
];

export interface Affected {
  areas: Set<Area>;
  /** Browser checks whose own script changed. */
  checks: Set<string>;
  /** The files that made every check run, if any did. */
  all: string[];
}

export function areasFor(files: string[]): Affected {
  const out: Affected = { areas: new Set(), checks: new Set(), all: [] };
  for (const file of files) {
    const own = /^tools\/e2e\/([\w-]+)\.ts$/.exec(file)?.[1];
    if (own && SUITES.some((s) => s.name === own)) {
      out.checks.add(own);
      continue;
    }
    const effect = RULES.find(([re]) => re.test(file))?.[1] ?? ALL;
    if (effect === "none") continue;
    if (effect === "all") out.all.push(file);
    else for (const a of effect) out.areas.add(a);
  }
  if (out.all.length) for (const a of ALL_AREAS) out.areas.add(a);
  return out;
}

// ---- workspace packages ----------------------------------------------------

interface Pkg {
  name: string;
  dir: string;
  deps: string[];
}

function workspace(): Pkg[] {
  const dirs = [...["packages", "apps"].flatMap((d) => readdirSync(join(root, d)).map((x) => `${d}/${x}`))];
  return dirs
    .filter((d) => existsSync(join(root, d, "package.json")))
    .map((dir) => {
      const json = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
      const deps = Object.keys({ ...json.dependencies, ...json.devDependencies }).filter((n) => n.startsWith("@gonnakeepthis/"));
      return { name: json.name as string, dir, deps };
    });
}

/**
 * Packages to typecheck for these files: the ones holding a changed file and
 * every package that depends on them. `everything` when a shared config or
 * the root dependencies changed.
 */
export function packagesFor(files: string[]): { names: string[]; tools: boolean; everything: boolean } {
  const pkgs = workspace();
  const everything = files.some((f) => /^(tsconfig[^/]*\.json|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/.test(f));
  const hit = new Set(pkgs.filter((p) => files.some((f) => f.startsWith(p.dir + "/"))).map((p) => p.name));
  // Dependents, until nothing new turns up.
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of pkgs) if (!hit.has(p.name) && p.deps.some((d) => hit.has(d))) (hit.add(p.name), (grew = true));
  }
  // tools/ imports package sources, so a package change can break it too.
  const tools = everything || hit.size > 0 || files.some((f) => f.startsWith("tools/") && /\.tsx?$/.test(f));
  return { names: everything ? pkgs.map((p) => p.name) : [...hit].sort(), tools, everything };
}
