import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Capture, readCapture } from "@gonnakeepthis/core";
import { FIXTURES } from "./paths";

/** The saved records of every schema version (fixtures/captures), and how the tests read them. */

export const CAPTURES = join(FIXTURES, "captures");
export const fixtureNames = readdirSync(CAPTURES).filter((f) => f.endsWith(".json")).sort();
export const raw = (name: string) => JSON.parse(readFileSync(join(CAPTURES, name), "utf8")) as Record<string, unknown>;
export const versionOf = (name: string) => Number(name.slice(1, 3));

/** Every leaf of `value` as [path, value], arrays by index. */
function leaves(value: unknown, path = ""): Array<[string, unknown]> {
  if (Array.isArray(value)) return value.length ? value.flatMap((v, i) => leaves(v, `${path}[${i}]`)) : [[path, []]];
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    return entries.length ? entries.flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k)) : [[path, {}]];
  }
  return [[path, value]];
}

/** What a record lost on the way in: leaves that are gone or changed. Additions are fine. */
export function losses(before: unknown, after: unknown): string[] {
  const now = new Map(leaves(after));
  const lost: string[] = [];
  for (const [path, value] of leaves(before)) {
    if (path === "schemaVersion") continue;
    if (Array.isArray(value) || (value && typeof value === "object")) continue; // empty containers: may fill with defaults
    if (!now.has(path)) lost.push(`${path} dropped (was ${JSON.stringify(value)})`);
    else if (now.get(path) !== value) lost.push(`${path} changed ${JSON.stringify(value)} -> ${JSON.stringify(now.get(path))}`);
  }
  return lost;
}

export const open = (name: string): Capture => {
  const outcome = readCapture(raw(name));
  if (!outcome.ok) throw new Error(`${name}: ${outcome.reason} ${"error" in outcome ? outcome.error : ""}`);
  return outcome.capture;
};

/** Every saved record, each under an id of its own, so all versions fit in one library. */
export const allVersions = (): Record<string, unknown>[] => fixtureNames.map((n) => ({ ...raw(n), id: `${raw(n).id as string}-v${versionOf(n)}` }));
