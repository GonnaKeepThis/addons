/**
 * Writes the saved libraries that tests/compat.test.ts opens. Run it when a
 * stored shape changes (a new CAPTURE_SCHEMA_VERSION, a new format version):
 *
 *   pnpm --filter @gonnakeepthis/compat fixtures
 *
 * It only ever ADDS files. A fixture is a library some version really wrote;
 * once saved it is history and never changes (fixtures.lock.json holds their
 * hashes, and the test fails if one changed or went missing).
 *
 * Record fixtures are cut from samples.ts by each version's own schema, read
 * from git at the commits listed in ERAS: what that version's Capture.parse
 * kept is exactly what it could store. That needs the full git history
 * (not a shallow clone). A version not in ERAS uses the working tree.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CAPTURE_SCHEMA_VERSION } from "@gonnakeepthis/core";
import { COMPAT_ROOT, FIXTURES, LOCK } from "./paths";
import { FILES, type FileId, SAMPLES } from "./samples";
import { makeFormatFixtures } from "./format-fixtures";

const REPO = join(COMPAT_ROOT, "../..");
const ERA_DIR = join(COMPAT_ROOT, ".eras");

/**
 * Commits where each schema version began and ended (the last commit before
 * the next bump). A record is cut by the era's LAST schema (everything that
 * version could hold) and must also pass its FIRST, so fields added within a
 * version without a bump would show up here as a failure.
 */
const ERAS: Record<number, [first: string, last: string]> = {
  1: ["1f25bc7", "78ee6a6^"],
  2: ["78ee6a6", "47eae52^"],
  3: ["47eae52", "685930d^"],
  4: ["685930d", "d91d3a9^"],
  5: ["d91d3a9", "7c1a9d2^"],
  6: ["7c1a9d2", "3ff0160^"],
  7: ["3ff0160", "dc1b919^"],
  8: ["dc1b919", "9605e28^"],
  9: ["9605e28", "8fc0ace^"],
  10: ["8fc0ace", "067edaa^"],
  11: ["067edaa", "be72f6c^"],
  12: ["be72f6c", "222a7c3^"],
  13: ["222a7c3", "947340e^"],
  14: ["947340e", "f31d6b9^"],
  15: ["f31d6b9", "23a1aa5^"],
  16: ["23a1aa5", "205d29b^"],
  17: ["205d29b", "7a1cff9"],
  // 18 (added, who put it into a pack): the working tree until the next bump names its commits.
};

export const fileHash = (id: FileId) => createHash("sha256").update(Buffer.from(FILES[id].base64, "base64")).digest("hex");
export const fileBytes = (id: FileId) => Buffer.from(FILES[id].base64, "base64");
const EXT: Record<string, string> = { "image/gif": "gif", "image/png": "png", "video/mp4": "mp4" };

type Schema = { safeParse(v: unknown): { success: boolean; data?: unknown; error?: { issues: unknown[] } } };

async function eraSchema(ref: string): Promise<Schema> {
  if (ref === "WORKTREE") return (await import("@gonnakeepthis/core")).Capture as Schema;
  const sha = execFileSync("git", ["rev-parse", "--short", ref], { cwd: REPO, encoding: "utf8" }).trim();
  const dir = join(ERA_DIR, sha);
  const file = join(dir, "capture.ts");
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, execFileSync("git", ["show", `${sha}:packages/core/src/capture.ts`], { cwd: REPO, encoding: "utf8" }));
  }
  const mod = (await import(pathToFileURL(file).href)) as { Capture: Schema; CAPTURE_SCHEMA_VERSION: number };
  return mod.Capture;
}

function write(path: string, data: string | Uint8Array, made: string[]): void {
  if (existsSync(path)) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  made.push(relative(FIXTURES, path));
}

export async function makeCaptureFixtures(made: string[]): Promise<void> {
  const hashes = Object.fromEntries((Object.keys(FILES) as FileId[]).map((id) => [id, fileHash(id)])) as Record<FileId, string>;
  for (const id of Object.keys(FILES) as FileId[]) {
    write(join(FIXTURES, "files", `${hashes[id]}.${EXT[FILES[id].mime]}`), fileBytes(id), made);
  }
  for (let v = 1; v <= CAPTURE_SCHEMA_VERSION; v++) {
    const todo = SAMPLES.filter((s) => s.since <= v && !existsSync(join(FIXTURES, "captures", `v${String(v).padStart(2, "0")}-${s.kind}.json`)));
    if (todo.length === 0) continue;
    const era = ERAS[v] ?? ["WORKTREE", "WORKTREE"];
    const [first, last] = [await eraSchema(era[0]), await eraSchema(era[1])];
    for (const sample of todo) {
      const raw: Record<string, unknown> = { ...sample.record(hashes), schemaVersion: v };
      const media = raw.media as Record<string, unknown>;
      if (media.stored !== "link") media.byteSize = fileBytes(sample.file).length;
      const cut = last.safeParse(raw);
      if (!cut.success) throw new Error(`v${v} ${sample.kind}: the version's own schema refuses the sample: ${JSON.stringify(cut.error?.issues[0])}`);
      const early = first.safeParse(cut.data);
      if (!early.success) throw new Error(`v${v} ${sample.kind}: the first commit of v${v} refuses what its last one wrote: ${JSON.stringify(early.error?.issues[0])}`);
      write(join(FIXTURES, "captures", `v${String(v).padStart(2, "0")}-${sample.kind}.json`), `${JSON.stringify(cut.data, null, 2)}\n`, made);
    }
  }
}

/** sha256 of every fixture file, so an edit to history fails the test. */
export function lockEntries(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) walk(path);
      else if (name.name !== "fixtures.lock.json") out[relative(FIXTURES, path)] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  walk(FIXTURES);
  return Object.fromEntries(Object.entries(out).sort());
}


async function main() {
  const made: string[] = [];
  await makeCaptureFixtures(made);
  await makeFormatFixtures(made);
  // The lock only grows: entries already there are kept as they are, so a
  // changed fixture still fails the test until someone looks at why.
  const old = existsSync(LOCK) ? (JSON.parse(readFileSync(LOCK, "utf8")) as Record<string, string>) : {};
  const now = lockEntries();
  const next = { ...now, ...old };
  writeFileSync(LOCK, `${JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 2)}\n`);
  console.log(made.length ? `Added:\n  ${made.join("\n  ")}` : "Nothing new: every version already has its fixtures.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
