import type { Platform } from "../platform";
import type { JobId } from "./jobs";

/**
 * What the AI jobs did on this device, by month: how many, how long, how
 * many failed, and about what the paid ones cost. It feeds the "sent this
 * month" line and "Check this device". It never leaves the device.
 */
export const LEDGER_KEY = "gonnakeepthis:ai-ledger";

export interface Tally {
  n: number;
  failed: number;
  ms: number;
  /** Estimated dollars, for paid connections. */
  usd: number;
}

/** month ("2026-12") -> job -> engine -> tally. This month and the one before are kept. */
export type Ledger = Record<string, Partial<Record<JobId, Record<string, Tally>>>>;

export interface Entry {
  job: JobId;
  engine: string;
  ok: boolean;
  ms: number;
  usd?: number;
}

const monthOf = (d: Date) => d.toISOString().slice(0, 7);

export function parseLedger(raw: unknown): Ledger {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Ledger = {};
  for (const [month, jobs] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}$/.test(month) || !jobs || typeof jobs !== "object") continue;
    const kept: Ledger[string] = {};
    for (const [job, engines] of Object.entries(jobs as Record<string, unknown>)) {
      if (!engines || typeof engines !== "object") continue;
      const row: Record<string, Tally> = {};
      for (const [engine, t] of Object.entries(engines as Record<string, Partial<Tally> | undefined>)) {
        const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
        row[engine] = { n: num(t?.n), failed: num(t?.failed), ms: num(t?.ms), usd: num(t?.usd) };
      }
      kept[job as JobId] = row;
    }
    out[month] = kept;
  }
  return out;
}

/** The ledger with one more entry; months older than the last one are dropped. */
export function tally(ledger: Ledger, e: Entry, now: Date): Ledger {
  const month = monthOf(now);
  const before = monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const jobs = { ...ledger[month] };
  const engines = { ...jobs[e.job] };
  const t = engines[e.engine] ?? { n: 0, failed: 0, ms: 0, usd: 0 };
  engines[e.engine] = { n: t.n + 1, failed: t.failed + (e.ok ? 0 : 1), ms: t.ms + Math.max(0, Math.round(e.ms)), usd: t.usd + (e.ok ? (e.usd ?? 0) : 0) };
  jobs[e.job] = engines;
  return { ...(ledger[before] ? { [before]: ledger[before] } : {}), [month]: jobs };
}

/** Notes one call. Counted on what is stored at that moment, so two calls ending together (here or in another page) both count. */
export async function note(p: Platform, e: Entry, now: () => Date = () => new Date()): Promise<void> {
  await p.storage.update(LEDGER_KEY, (stored) => ({ [LEDGER_KEY]: tally(parseLedger(stored[LEDGER_KEY]), e, now()) }));
}

export async function readLedger(p: Platform): Promise<Ledger> {
  return parseLedger((await p.storage.get([LEDGER_KEY]))[LEDGER_KEY]);
}
