/**
 * What the diary says so far, in numbers a person can read. Computed from the
 * events on the device; the Settings page shows it next to the export.
 */
import type { DiaryEvent, PickEvent, PickerEvent } from "./events";
import type { z } from "zod";

type Pick = z.infer<typeof PickEvent>;
type Session = z.infer<typeof PickerEvent>;

export interface DiaryReport {
  events: number;
  since?: string;
  days: number;
  keeps: { saved: number; duplicates: number; failed: number; byVia: Record<string, number>; bySite: Record<string, number>; fromComments: number };
  picker: {
    opens: number;
    sessions: number;
    picked: number;
    /** Closed without picking. */
    abandoned: number;
    /** Median time from opening to picking, ms. */
    medianMsToPick?: number;
    /** Picks where something was typed, against picks from the first screen. */
    typedPicks: number;
    firstScreenPicks: number;
    /** Picks while the first screen was ordered for the reply. */
    suggestedSessions: number;
    insertFailed: number;
    byOutcome: Record<string, number>;
    byHost: Record<string, number>;
  };
  finding: {
    librarySearches: number;
    libraryOpens: number;
    /** Which item fields held the search words of picks that were typed for. */
    matchedBy: Record<string, number>;
    /** Typed picks whose words matched none of the item's fields (found by fuzzy match or luck). */
    unmatched: number;
  };
  uses: { total: number; fromLibrary: number; fromPicker: number; byAction: Record<string, number>; neverTagged: number; template: { near: number; hashed: number } };
  tagging: { added: number; removed: number };
  problems: Array<{ where: string; what: string; count: number }>;
  switches: number;
  lifecycle: { installs: number; updates: number; startups: number; /** A start or install with fewer items than the snapshot before it. */ shrinks: number };
  latest?: Extract<DiaryEvent, { kind: "snapshot" }>;
}

const bump = (m: Record<string, number>, k: string | undefined, n = 1) => {
  if (k) m[k] = (m[k] ?? 0) + n;
};

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
};

export function diaryReport(events: readonly DiaryEvent[]): DiaryReport {
  const r: DiaryReport = {
    events: events.length,
    days: 0,
    keeps: { saved: 0, duplicates: 0, failed: 0, byVia: {}, bySite: {}, fromComments: 0 },
    picker: { opens: 0, sessions: 0, picked: 0, abandoned: 0, typedPicks: 0, firstScreenPicks: 0, suggestedSessions: 0, insertFailed: 0, byOutcome: {}, byHost: {} },
    finding: { librarySearches: 0, libraryOpens: 0, matchedBy: {}, unmatched: 0 },
    uses: { total: 0, fromLibrary: 0, fromPicker: 0, byAction: {}, neverTagged: 0, template: { near: 0, hashed: 0 } },
    tagging: { added: 0, removed: 0 },
    problems: [],
    switches: 0,
    lifecycle: { installs: 0, updates: 0, startups: 0, shrinks: 0 },
  };
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  if (sorted.length) {
    r.since = sorted[0]!.at;
    r.days = new Set(sorted.map((e) => e.at.slice(0, 10))).size;
  }
  const msToPick: number[] = [];
  const problems = new Map<string, { where: string; what: string; count: number }>();
  let lastItems: number | undefined;

  for (const e of sorted) {
    switch (e.kind) {
      case "keep":
        if (e.result === "saved") r.keeps.saved++;
        else if (e.result === "duplicate") r.keeps.duplicates++;
        else r.keeps.failed++;
        if (e.result !== "failed") {
          bump(r.keeps.byVia, e.via);
          bump(r.keeps.bySite, e.site);
          if (e.from === "comment") r.keeps.fromComments++;
        }
        break;
      case "picker-open":
        r.picker.opens++;
        break;
      case "picker":
        session(r, e, msToPick);
        break;
      case "pick":
        pick(r, e);
        break;
      case "library":
        if (e.action === "search") r.finding.librarySearches++;
        if (e.action === "open") r.finding.libraryOpens++;
        if (e.action === "tag") r.tagging.added += e.count ?? 1;
        if (e.action === "untag") r.tagging.removed += e.count ?? 1;
        break;
      case "problem": {
        const key = `${e.where}\n${e.what}`;
        const p = problems.get(key) ?? { where: e.where, what: e.what, count: 0 };
        p.count++;
        problems.set(key, p);
        break;
      }
      case "switch":
        r.switches++;
        break;
      case "lifecycle":
        if (e.what === "install") r.lifecycle.installs++;
        else if (e.what === "startup") r.lifecycle.startups++;
        else r.lifecycle.updates++;
        if (e.items !== undefined && lastItems !== undefined && e.items < lastItems) r.lifecycle.shrinks++;
        if (e.items !== undefined) lastItems = e.items;
        break;
      case "snapshot":
        r.latest = e;
        lastItems = e.items;
        break;
    }
  }
  const mid = median(msToPick);
  if (mid !== undefined) r.picker.medianMsToPick = mid;
  r.problems = [...problems.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  return r;
}

function session(r: DiaryReport, e: Session, msToPick: number[]) {
  r.picker.sessions++;
  bump(r.picker.byOutcome, e.outcome);
  bump(r.picker.byHost, e.host ?? "unknown");
  if (e.suggested) r.picker.suggestedSessions++;
  if (e.insertFailed) r.picker.insertFailed++;
  const picked = !["escaped", "clicked-away", "toggled", "error"].includes(e.outcome);
  if (picked) {
    r.picker.picked++;
    msToPick.push(e.ms);
    if (e.typed) r.picker.typedPicks++;
    else r.picker.firstScreenPicks++;
  } else r.picker.abandoned++;
}

function pick(r: DiaryReport, e: Pick) {
  r.uses.total++;
  if (e.from === "picker") r.uses.fromPicker++;
  else r.uses.fromLibrary++;
  bump(r.uses.byAction, e.action);
  if (!e.item.tagged && !e.item.ai) r.uses.neverTagged++;
  if (e.item.template !== undefined) {
    r.uses.template.hashed++;
    if (e.item.template <= 10) r.uses.template.near++;
  }
  if (e.typed) {
    if (e.matched.length) for (const m of e.matched) bump(r.finding.matchedBy, m);
    else r.finding.unmatched++;
  }
}
