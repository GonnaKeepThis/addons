/**
 * Whether suggestions beat the plain order, measured on the device.
 *
 * Each time you pick a reaction while replying, the picker notes where that
 * item stood in the suggested order and where it would have stood in plain
 * frecency order (most used, most recent). Only these ranks are kept: no
 * text, no ids. Mean reciprocal rank (1 for first place, 1/2 for second, ...)
 * says which order puts your pick nearer the top.
 */
import { z } from "zod";

export const SuggestStats = z.object({
  picks: z.number().int().nonnegative().default(0),
  /** Sum of 1/rank in the suggested order. */
  rrSuggested: z.number().nonnegative().default(0),
  /** Sum of 1/rank in frecency order. */
  rrPlain: z.number().nonnegative().default(0),
  /** Picks that were first in each order. */
  firstSuggested: z.number().int().nonnegative().default(0),
  firstPlain: z.number().int().nonnegative().default(0),
  /** Picks among the first 8 (the picker's first two rows). */
  topSuggested: z.number().int().nonnegative().default(0),
  topPlain: z.number().int().nonnegative().default(0),
  since: z.iso.datetime().optional(),
});
export type SuggestStats = z.infer<typeof SuggestStats>;

export const TOP_N = 8;

export const emptyStats = (): SuggestStats => SuggestStats.parse({});

/** Ranks are 1-based. */
export function addPick(stats: SuggestStats, suggestedRank: number, plainRank: number, now = new Date()): SuggestStats {
  if (!(suggestedRank >= 1) || !(plainRank >= 1)) return stats;
  return {
    picks: stats.picks + 1,
    rrSuggested: stats.rrSuggested + 1 / suggestedRank,
    rrPlain: stats.rrPlain + 1 / plainRank,
    firstSuggested: stats.firstSuggested + (suggestedRank === 1 ? 1 : 0),
    firstPlain: stats.firstPlain + (plainRank === 1 ? 1 : 0),
    topSuggested: stats.topSuggested + (suggestedRank <= TOP_N ? 1 : 0),
    topPlain: stats.topPlain + (plainRank <= TOP_N ? 1 : 0),
    since: stats.since ?? now.toISOString(),
  };
}

export interface StatsSummary {
  picks: number;
  mrrSuggested: number;
  mrrPlain: number;
  topSuggested: number;
  topPlain: number;
}

export function summarize(stats: SuggestStats): StatsSummary {
  const n = Math.max(1, stats.picks);
  return {
    picks: stats.picks,
    mrrSuggested: stats.rrSuggested / n,
    mrrPlain: stats.rrPlain / n,
    topSuggested: stats.topSuggested / n,
    topPlain: stats.topPlain / n,
  };
}
