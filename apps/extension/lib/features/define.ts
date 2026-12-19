import { extras } from "#gk-extras";
import type { IconName } from "../../ui/icons";
import { TERMS } from "../../ui/copy";
import type { Platform } from "../platform";
import type { StoredSetting } from "./stored";

/**
 * The feature registry: each power of the product says once what it is, how
 * its settings travel, what it needs on this device, whether it can run here,
 * what leaves the device, and what it can be asked to do.
 *
 * An index, not a form builder: screens (sheets, sections) stay hand-made and
 * read their facts from here. Stored keys and setting ids are the ones the
 * product already uses; settings sync is live, so a feature never renames
 * them.
 */

/**
 * How one setting travels between the person's devices.
 * - all-devices: follows settings sync;
 * - this-device: never leaves (what this computer has, or a quick switch);
 * - secret: a key; only inside an end-to-end encrypted library, and only
 *   when the person said "on all my devices".
 */
export type SyncRule = "all-devices" | "this-device" | "secret";

export interface SettingDecl {
  /** The setting id (lib/settings-sync.ts), or a family ending in ".*" ("overlay.hidden.*"). */
  id: string;
  sync: SyncRule;
}

/**
 * One stored key a feature owns. Either nothing in it travels (a store-level
 * this-device rule, and no setting ids: ids exist only for what travels), or
 * it lists its setting ids with their rules and the settings-sync projection.
 */
export type StoreDecl =
  | { key: string; sync: "this-device" }
  | { key: string; settings: readonly SettingDecl[]; stored: (env: { builtinAi: boolean }) => StoredSetting };

/** The settings a store holds that have ids (none for a this-device store). */
export const storeSettings = (s: StoreDecl): readonly SettingDecl[] => ("settings" in s ? s.settings : []);

/** Something this device must have or allow. Readiness is judged from these, never from a synced choice. */
export type Requirement =
  | { kind: "permission"; permissions: readonly string[] }
  /** consent: Firefox's data categories sent there besides website content, asked about with the access. */
  | { kind: "origins"; origins: readonly string[]; consent?: readonly string[] }
  /** A key stored here (a setting id starting with "secret."). */
  | { kind: "key"; id: string; name: string }
  /** The picked folder, with the person's OK to write there (Chrome). */
  | { kind: "folder-access" }
  /** Something the engine itself must offer (Chrome's built-in model). */
  | { kind: "engine"; what: string }
  /** A keyboard shortcut for this command; the browser owns the binding. */
  | { kind: "shortcut"; command: string }
  /** The library's passphrase, entered once on this device so its key is here. */
  | { kind: "passphrase" }
  /**
   * Something a build's extras judge themselves: `what` and `data` are
   * theirs. With `fix`, a sheet shows their "needs.extra" place, which offers it.
   */
  | { kind: "extra"; what: string; data?: Readonly<Record<string, string>>; fix?: true };

export interface Readiness {
  /** off: not switched on. ready: on and able to run here. needs-you: on (often chosen on another device) but something here is missing. */
  state: "off" | "ready" | "needs-you";
  /** The tile's one status line. (Not named "status": the copy check skips that key as code.) */
  line: string;
  /** What is missing here, when needs-you. */
  missing?: readonly Requirement[];
  /** The same, in plain words. */
  why?: string;
}

/** The "what leaves this device" line. No `to`: nothing leaves, or only to a place on this computer. */
export interface LeavesLine {
  to?: string;
  text: string;
}

/**
 * One power inside a feature (AI: tagging, picture tools). Each judges its own
 * readiness and says what it sends; the feature's tile shows the worst of them.
 */
export interface Capability<Here = unknown> {
  id: string;
  label: string;
  readiness(h: Here): Readiness;
  leaves(h: Here): LeavesLine;
}

export interface FeatureCommand {
  id: string;
  label: string;
  group: "Do" | "Settings";
  icon: IconName;
  keywords?: string;
  run(p: Platform): void | Promise<void>;
}

/** One row of the "Same on your other devices" list at a section's foot. */
export interface SyncRow {
  ids: string[];
  label: string;
  note?: string;
}

export interface Feature<Here = unknown> {
  id: string;
  /** From the glossary (ui/copy.ts TERMS). */
  title: string;
  icon: IconName;
  /** Where its settings live today, for links. */
  section: string;
  stores: readonly StoreDecl[];
  /** Further stored keys whose change can change what `here` reads. */
  watches?: readonly string[];
  /** Reads what this device has for the feature. */
  here(p: Platform): Promise<Here>;
  /** What the feature needs on this device, given what it has. */
  requires(h: Here): Requirement[];
  /** The powers inside it, when there is more than one. Then readiness is worstOf() them. */
  capabilities?: readonly Capability<Here>[];
  readiness(h: Here): Readiness;
  leaves(h: Here): LeavesLine;
  /**
   * A short extra for the tile ("3 waiting"), read live. Cheap, may be async,
   * and never part of readiness: a feature is ready or not without it.
   */
  detail?(h: Here, p: Platform): Promise<string | undefined>;
  /** The rows at the foot of its settings, when settings sync is on. */
  syncRows(h: Here): SyncRow[];
  commands: readonly FeatureCommand[];
  /** The browser checks (tools/e2e) that cover it. */
  e2e: readonly string[];
}

/** Any feature, whatever it reads. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyFeature = Feature<any>;

const GLOSSARY = new Set<string>(Object.values(TERMS));

/** A feature's title is exactly one glossary term: the add-on's, or one a build's extras add (read when asked, never at load). */
export const isGlossaryTitle = (title: string) => GLOSSARY.has(title) || Object.values(extras.terms ?? {}).includes(title);

export function defineFeature<Here>(f: Feature<Here>): Feature<Here> {
  if (!isGlossaryTitle(f.title)) throw new Error(`Feature ${f.id}: "${f.title}" is not a glossary term (ui/copy.ts)`);
  for (const s of f.stores) {
    if (!("settings" in s)) continue;
    if (!s.settings.length) throw new Error(`Feature ${f.id}: ${s.key} lists no settings; a store where nothing travels is sync "this-device"`);
    for (const d of s.settings) {
      if ((d.sync === "secret") !== d.id.startsWith("secret.")) throw new Error(`Feature ${f.id}: ${d.id} and sync "${d.sync}" disagree`);
    }
  }
  const caps = f.capabilities?.map((c) => c.id) ?? [];
  if (new Set(caps).size !== caps.length) throw new Error(`Feature ${f.id}: capability ids repeat`);
  return f;
}

const RANK: Record<Readiness["state"], number> = { off: 0, ready: 1, "needs-you": 2 };

/**
 * The tile for a feature with capabilities: the worst of them, where
 * needs-you beats ready and ready beats off (one power on makes the tile on).
 * The line names the capability that needs attention; when all is well it is
 * `ready(lines)` (default: the ready lines joined), and `off` when none is on.
 */
export function worstOf<Here>(caps: readonly Capability<Here>[], h: Here, opts: { off: string; ready?: (lines: string[]) => string }): Readiness {
  const all = caps.map((c) => ({ c, r: c.readiness(h) }));
  const worst = all.reduce((a, b) => (RANK[b.r.state] > RANK[a.r.state] ? b : a), all[0]!);
  if (worst.r.state === "off") return { state: "off", line: opts.off };
  if (worst.r.state === "needs-you") return worst.r;
  const lines = all.filter((x) => x.r.state === "ready").map((x) => x.r.line).filter(Boolean);
  return { state: "ready", line: opts.ready ? opts.ready(lines) : lines.join(", ") };
}

/** The keys a feature reads, for watching. */
export const watchedKeys = <H>(f: Feature<H>): string[] => [...f.stores.map((s) => s.key), ...(f.watches ?? [])];

/** The declaration of a setting id, matching ".*" families. */
export function settingDecl<H>(f: Feature<H>, id: string): SettingDecl | undefined {
  for (const s of f.stores) for (const d of storeSettings(s)) if (d.id === id || (d.id.endsWith(".*") && id.startsWith(d.id.slice(0, -1)))) return d;
  return undefined;
}

/** Which of the permission and origin requirements this device lacks. Keys, folders and engine needs are judged by the feature. */
export async function missingAccess(p: Platform, requires: readonly Requirement[]): Promise<Requirement[]> {
  const out: Requirement[] = [];
  for (const r of requires) {
    if (r.kind === "permission" && !(await p.permissions.has({ permissions: [...r.permissions] }))) out.push(r);
    if (r.kind === "origins" && r.origins.length && !((await p.permissions.has({ origins: [...r.origins] })) && (await p.permissions.hasDataConsent()))) out.push(r);
  }
  return out;
}
