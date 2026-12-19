/** Running the commands of a tier: timed, with a summary at the end. */
import { spawn } from "node:child_process";
import { root } from "./changes";

export interface StepResult {
  label: string;
  ok: boolean;
  seconds: number;
  output: string;
}

/**
 * Runs a command. `quiet` keeps its output until it ends (and shows it only
 * on failure), so steps can run side by side without mixing their lines.
 */
export function step(label: string, command: string, args: string[], { quiet = false, env = process.env }: { quiet?: boolean; env?: NodeJS.ProcessEnv } = {}): Promise<StepResult> {
  const t0 = Date.now();
  if (!quiet) console.log(`\n▶ ${label}: ${[command, ...args].join(" ")}`);
  return new Promise((done) => {
    const child = spawn(command, args, { cwd: root, stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit", env });
    let output = "";
    child.stdout?.on("data", (d) => (output += d));
    child.stderr?.on("data", (d) => (output += d));
    child.on("close", (code) => {
      const result = { label, ok: code === 0, seconds: (Date.now() - t0) / 1000, output };
      if (quiet && !result.ok) console.log(`\n---- ${label} failed ----\n${output.trimEnd()}`);
      done(result);
    });
  });
}

export function summary(tier: string, results: StepResult[], started: number): boolean {
  const ok = results.every((r) => r.ok);
  console.log(`\n${tier}:`);
  for (const r of results) console.log(`  ${r.ok ? "ok  " : "FAIL"} ${r.label.padEnd(24)} ${r.seconds.toFixed(1).padStart(6)} s`);
  console.log(`${tier}: ${ok ? "passed" : "FAILED"} in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  return ok;
}
