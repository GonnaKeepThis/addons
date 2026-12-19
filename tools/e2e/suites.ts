/**
 * The browser checks, each with the areas it covers. `pnpm e2e` runs them
 * all; `pnpm land` runs the ones whose areas a change touches (see
 * tools/tiers/affected.ts). When a feature registry exists, its features
 * name these areas.
 *
 * Adding a check: put the script in tools/e2e/, add it here with its areas.
 * A script nobody lists here never runs in any tier.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { builtExtension } from "../ext-dir";
import { isParked, type ParkedFeature } from "./parked";

export type Area =
  | "keep" // keeping from pages, right-click, saving modes
  | "picker" // the picker on pages, popup and sidebar
  | "library" // library grid, detail, keys, import
  | "settings" // the options page and its sheets
  | "sites" // opt-in sites beyond Reddit
  | "sync" // bucket sync, link codes, devices
  | "extras" // what a build's extras add (their own checks, in their folder's e2e/suites.ts)
  | "folder" // the folder copy
  | "ai" // AI tagging and AI edits
  | "maker" // GIF maker and picture editor
  | "diary"; // usage diary

export interface Suite {
  /** Also the script name: tools/e2e/<name>.ts and `pnpm e2e <name>`. */
  name: string;
  areas: Area[];
  /**
   * The check is about a parked feature (apps/extension/lib/parked.ts): it
   * runs only against a build that brings it back, `pnpm e2e:parked`.
   */
  parked?: ParkedFeature;
  /**
   * The check needs a build with extras (GONNAKEEPTHIS_EXTRAS) that brings
   * what it checks: it runs only against such a build.
   */
  extras?: true;
  /** The folder holding the script, when it is not this one (a check the extras bring). */
  dir?: string;
}

const PUBLIC: Suite[] = [
  { name: "look", areas: ["library", "settings", "picker", "keep", "maker"] },
  { name: "control-center", areas: ["settings", "folder", "ai", "diary", "sync", "extras", "sites"] },
  { name: "picker", areas: ["picker"] },
  { name: "reddit-import", areas: ["library"] },
  { name: "welcome", areas: ["picker", "keep", "library"] },
  { name: "chat", areas: ["picker", "sites"] },
  { name: "save", areas: ["keep"] },
  { name: "video", areas: ["keep"] },
  { name: "cut", areas: ["keep", "maker", "sites"] },
  { name: "bluesky", areas: ["sites", "keep", "settings"] },
  { name: "discord", areas: ["sites", "keep"] },
  { name: "sync", areas: ["sync", "settings"] },
  { name: "keep", areas: ["keep"] },
  { name: "link", areas: ["keep", "library", "settings"], parked: "keepLink" },
  { name: "import", areas: ["library"] },
  { name: "find-text", areas: ["library", "picker"] },
  { name: "ux", areas: ["library"] },
  { name: "map", areas: ["settings", "library"] },
  { name: "link-code", areas: ["sync", "settings"] },
  { name: "lists", areas: ["library", "picker"] },
  { name: "made", areas: ["maker", "picker"] },
  { name: "enter", areas: ["settings", "sync"] },
  { name: "hover", areas: ["library"] },
  { name: "around", areas: ["library"] },
  { name: "versions", areas: ["library"] },
  { name: "buttons", areas: ["keep", "settings"] },
  { name: "open-tabs", areas: ["keep", "sites"] },
  { name: "thread", areas: ["keep"] },
  { name: "seen", areas: ["keep", "library"] },
  { name: "grid", areas: ["library"] },
  { name: "drag", areas: ["library"] },
  { name: "folder", areas: ["folder", "settings"] },
  { name: "ai-scan", areas: ["ai", "settings"] },
  { name: "reads", areas: ["ai", "settings", "library"] },
  { name: "own-model", areas: ["ai", "settings", "library"] },
  { name: "maker", areas: ["maker"] },
  { name: "diary", areas: ["diary", "picker", "maker"], parked: "diary" },
  { name: "still", areas: ["maker"] },
  { name: "lift", areas: ["maker"] },
  { name: "clean", areas: ["maker", "ai"] },
];

/**
 * The checks a build's extras bring: GONNAKEEPTHIS_EXTRAS names their
 * folder, and its e2e/suites.ts (when there is one) lists them as
 * `SUITES`, each script in that e2e folder. They run only against a build
 * with extras.
 */
async function extraSuites(): Promise<Suite[]> {
  const folder = process.env.GONNAKEEPTHIS_EXTRAS;
  const file = folder ? join(resolve(folder), "e2e", "suites.ts") : "";
  if (!file || !existsSync(file)) return [];
  const listed = ((await import(file)) as { SUITES?: Suite[] }).SUITES ?? [];
  return listed.map((s) => ({ ...s, extras: true, dir: join(resolve(folder!), "e2e") }));
}

export const SUITES: Suite[] = [...PUBLIC, ...(await extraSuites())];

/** Whether the build under test was made with extras (the marker apps/extension/wxt.config.ts writes beside it). */
export function builtWithExtras(): boolean {
  const marker = `${builtExtension("chrome")}.edition`;
  return existsSync(marker) && readFileSync(marker, "utf8").trim() === "extras";
}

/** Whether a check can run against the build under test. */
export const runnable = (s: Suite): boolean => (!s.parked || !isParked(s.parked)) && (!s.extras || builtWithExtras());

export const ALL_AREAS: Area[] = [...new Set(SUITES.flatMap((s) => s.areas))];
