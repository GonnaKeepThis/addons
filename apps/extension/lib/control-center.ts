import { extras } from "#gk-extras";
import type { ComponentType } from "react";
import { moment, TERMS } from "../ui/copy";
import type { ExtraRow, Shown } from "./extras/types";
import {
  type AnyFeature,
  aiFeature,
  buttonsFeature,
  diaryFeature,
  folderFeature,
  lookFeature,
  pickerFeature,
  type Readiness,
  savingFeature,
  sitesFeature,
  syncFeature,
  watchedKeys,
} from "./features";
import { isParked } from "./parked";
import type { Platform } from "./platform";
import { KEEP_SITES } from "./sites";

/**
 * The Control Center's index: every power of the product, on or off, in three
 * groups. Grouping and order live here, not on the features (the Feature shape
 * stays as the registry has it). Each row reads its facts from one registry
 * feature; Help is the one row without a feature of its own: it reads the usage
 * diary, the first thing inside it.
 */
export type BuiltInRowId = "keeping" | "folder" | "sync" | "buttons" | "picker" | "sites" | "ai" | "look" | "lab";
/** A built-in row, or one a build's extras add (lib/extras/types.ts ExtraRow). */
export type RowId = BuiltInRowId | (string & {});

export interface RowDecl {
  id: RowId;
  /** One glossary term. */
  title: string;
  feature: AnyFeature;
  /** Only on a row the extras add: whether it shows here (always, without), and its sheet. */
  shown?: Shown;
  opensFrom?(hash: string): boolean;
  sheet?: ComponentType<{ onClose(): void }>;
}

const ROW: Record<BuiltInRowId, RowDecl> = {
  keeping: { id: "keeping", title: TERMS.keeping, feature: savingFeature },
  folder: { id: "folder", title: TERMS.folder, feature: folderFeature },
  sync: { id: "sync", title: TERMS.sync, feature: syncFeature },
  buttons: { id: "buttons", title: TERMS.buttons, feature: buttonsFeature },
  picker: { id: "picker", title: TERMS.picker, feature: pickerFeature },
  sites: { id: "sites", title: TERMS.sites, feature: sitesFeature },
  ai: { id: "ai", title: TERMS.ai, feature: aiFeature },
  look: { id: "look", title: TERMS.look, feature: lookFeature },
  // Hand-declared: Help is a place, not a feature. Its line is the diary's.
  lab: { id: "lab", title: TERMS.help, feature: diaryFeature },
};

/**
 * Rows whose whole content is parked (lib/parked.ts) leave the Control Center:
 * Sites held Bluesky (the picker's Firefox text-box sites move into the Picker
 * sheet). Keeping stays even with the file-or-link choice parked: it holds the
 * switch for new Reddit saves. A row the extras add may also hide at run time
 * (its `shown`, see ControlCenter.tsx).
 */
const rowParked: Partial<Record<RowId, () => boolean>> = {
  sites: () => KEEP_SITES.length === 0,
};
export const isRowShown = (id: RowId): boolean => !rowParked[id]?.();

/** The extras' rows (lib/extras/types.ts ExtraRow), read on first use like the feature registry. */
const extraRows = (): readonly ExtraRow[] => extras.features?.rows ?? [];
const asDecl = (r: ExtraRow): RowDecl => ({
  id: r.id,
  title: r.title,
  feature: r.feature,
  sheet: r.sheet,
  ...(r.shown ? { shown: r.shown } : {}),
  ...(r.opensFrom ? { opensFrom: r.opensFrom } : {}),
});
const joining = (group: ExtraRow["group"]): RowDecl[] => extraRows().filter((r) => r.group === group).map(asDecl);

let groups: readonly { title: string; rows: readonly RowDecl[] }[] | undefined;
/** The three groups and their rows, the extras' at the end of the group each joins. */
export const GROUPS = (): readonly { title: string; rows: readonly RowDecl[] }[] =>
  (groups ??= [
    { title: "Your library", rows: [ROW.keeping, ROW.folder, ROW.sync, ...joining("library")] },
    { title: "On pages", rows: [ROW.buttons, ROW.picker, ROW.sites, ...joining("pages")] },
    { title: "Extras", rows: [ROW.ai, ROW.look, ROW.lab, ...joining("extras")] },
  ]
    .map((g) => ({ ...g, rows: g.rows.filter((r) => isRowShown(r.id)) }))
    .filter((g) => g.rows.length > 0));

export const ROWS = (): readonly RowDecl[] => GROUPS().flatMap((g) => g.rows);

export interface RowStatus {
  id: RowId;
  title: string;
  /** Undefined while loading, or when the feature could not be read: never shown as "off". */
  readiness?: Readiness;
  /** The registry's live extra ("3 waiting"). */
  detail?: string;
}

/** One row's status, read through the registry. A feature that fails to read is unknown, not off. */
export async function readStatus(p: Platform, row: RowDecl): Promise<RowStatus> {
  try {
    const here = await row.feature.here(p);
    const readiness = row.feature.readiness(here);
    const detail = await row.feature.detail?.(here, p).catch(() => undefined);
    return { id: row.id, title: row.title, readiness, ...(detail ? { detail } : {}) };
  } catch {
    return { id: row.id, title: row.title };
  }
}

/** Every Control Center row's status, in row order. Safe from any extension page. */
export const readStatuses = (p: Platform): Promise<RowStatus[]> => Promise.all(ROWS().map((r) => readStatus(p, r)));

/** The stored keys whose change can change a row. */
export const watchKeys = (): string[] => [...new Set(ROWS().flatMap((r) => watchedKeys(r.feature)))];

/**
 * A row's status line in the Control Center: the registry's line, its live
 * extra, and why it needs you. Two rows say it their own way: Sync off drops
 * the sync line's call to action ("· sync", a button elsewhere), and Help names
 * the diary its line belongs to. Empty while loading: never an "off" that
 * isn't true.
 */
/** The Help row's line: both of its jobs, in one clause. */
export const HELP_LINE = "Check what works, report what doesn\u2019t";

/** What an off row is for, in the feature's own words: shown only while off, so an off row explains itself. */
const OFF_NOTE: Partial<Record<RowId, string>> = {
  folder: "a copy on this computer that outlives the browser",
  sync: "the same library on every device",
  buttons: "a Keep button over pictures",
  ai: "tags what you keep, powers Make",
  lab: "your own habits, kept here",
};

/** One part of a status line: a terse fact (facts face) or an explaining clause (prose face). */
export interface LinePart {
  text: string;
  kind: "fact" | "clause";
  /** What a terse fact means, in a sentence: its help card. */
  help?: string;
}

/** What a row's live extra means, where the words alone don't say. */
const DETAIL_HELP: Partial<Record<RowId, string>> = {
  ai: "Pictures still to be tagged by AI. They are done in the background, a few at a time, while the browser is open.",
};

/** A row's status line as parts: the registry's line is the fact; why it needs you and what an off row is for are clauses. */
export function rowLineParts(s: RowStatus | undefined): LinePart[] {
  const r = s?.readiness;
  if (!s || !r) return [];
  let line = r.line;
  if (s.id === "sync" && r.state === "off") line = line.split(" · ")[0]!;
  // With the diary parked, Help holds Check everything and Report a problem.
  if (s.id === "lab" && isParked("diary")) return [{ text: HELP_LINE, kind: "clause" }];
  if (s.id === "lab") line = `${TERMS.diary} ${r.state === "off" ? "off" : line.charAt(0).toLowerCase() + line.slice(1)}`;
  // The registry line is a fact, unless it carries its own clause ("On, with your search words").
  const parts: LinePart[] = [{ text: line, kind: line.includes(", ") ? "clause" : "fact" }];
  if (r.state === "needs-you" && r.why) parts.push({ text: r.why, kind: "clause" });
  const off = OFF_NOTE[s.id] ?? extraRows().find((x) => x.id === s.id)?.offNote;
  if (r.state === "off" && off) parts.push({ text: off, kind: "clause" });
  if (s.detail) parts.push({ text: s.detail, kind: "fact", ...(DETAIL_HELP[s.id] ? { help: DETAIL_HELP[s.id]! } : {}) });
  return parts;
}

/** The Help row while an answer to a report waits to be read. */
export function rowLine(s: RowStatus | undefined): string {
  return rowLineParts(s)
    .map((p) => p.text)
    .join(" · ");
}

export interface Overall {
  state: "ready" | "needs-you";
  line: string;
  /** The rows that need the person, in row order. */
  needs: RowId[];
}

/** The status pill: all in order, or what needs you. Rows still loading count as in order. */
export function overallStatus(rows: readonly RowStatus[]): Overall {
  const needs = rows.filter((r) => r.readiness?.state === "needs-you");
  if (!needs.length) return { state: "ready", line: moment("allInOrder"), needs: [] };
  return {
    state: "needs-you",
    line: needs.length === 1 ? `${needs[0]!.title} needs you` : `${needs.length} need you`,
    needs: needs.map((r) => r.id),
  };
}

/**
 * Which sheet an address opens. Old section links (#folder, #ai, #connect-sync)
 * keep working: each opens the sheet that now holds it. An extras' row opens
 * from its id and its own older addresses (#id?code=… included).
 */
export interface SheetTarget {
  sheet: RowId;
  /** A view inside the sheet: AI's tagging settings, or every sync setting. */
  view?: "details";
}

const HASH_SHEET: Record<string, SheetTarget> = {
  saving: { sheet: "keeping" },
  keeping: { sheet: "keeping" },
  folder: { sheet: "folder" },
  // Sync and its areas: the Sync sheet picks its own tab from the address.
  sync: { sheet: "sync" },
  "sync-settings": { sheet: "sync", view: "details" },
  "connect-sync": { sheet: "sync" },
  "link-browser": { sheet: "sync" },
  "join-sync": { sheet: "sync" },
  devices: { sheet: "sync" },
  "recently-removed": { sheet: "sync" },
  "sync-history": { sheet: "sync" },
  buttons: { sheet: "buttons" },
  picker: { sheet: "picker" },
  suggestions: { sheet: "picker" },
  sites: { sheet: "sites" },
  "connect-ai": { sheet: "ai" },
  ai: { sheet: "ai", view: "details" },
  look: { sheet: "look" },
  // Help: its row was the Lab once, and older links still say so.
  help: { sheet: "lab" },
  lab: { sheet: "lab" },
  diary: { sheet: "lab" },
  check: { sheet: "lab" },
};

export function sheetFromHash(hash: string): SheetTarget | undefined {
  const name = hash.replace(/^#/, "").split("?")[0] ?? "";
  const extra = extraRows().find((r) => r.id === name || r.hashes?.includes(name));
  const target = HASH_SHEET[name] ?? (extra ? { sheet: extra.id } : undefined);
  if (!target || isRowShown(target.sheet)) return target;
  // A row that left: its Firefox text-box sites live in the Picker sheet; the rest open nothing.
  return target.sheet === "sites" ? { sheet: "picker" } : undefined;
}

/**
 * The address of a sheet, for links and the history: in the row's own word
 * (#keeping, #help), whatever its id was once. Older addresses still open it.
 */
export const sheetHash = (t: SheetTarget): string =>
  t.sheet === "ai" ? (t.view ? "ai" : "connect-ai") : t.sheet === "sync" && t.view ? "sync-settings" : t.sheet === "lab" ? "help" : t.sheet;

/** The page the Control Center lives on. */
export const CONTROL_CENTER_PATH = "/options.html";
