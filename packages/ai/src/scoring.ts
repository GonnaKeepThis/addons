import type { EnrichmentResult } from "@gonnakeepthis/core";
import { z } from "zod";

/**
 * What a fixture expects. Deliberately loose: reactions have several right
 * answers, so a case passes on "any of these intents" rather than one label.
 */
export const EvalExpectation = z.object({
  /** At least one of these must be among the returned intents. */
  anyIntent: z.array(z.string()).default([]),
  /** None of these may be returned (the obvious wrong reading). */
  forbiddenIntents: z.array(z.string()).default([]),
  /** Accepted meme names, case-insensitive; null means "should not name a meme". */
  memeNames: z.array(z.string()).nullable().optional(),
  /** Substrings that must appear in imageText, case-insensitive. */
  imageTextIncludes: z.array(z.string()).default([]),
  /**
   * At least one of these must appear in a tag or the meme name: a name only
   * the thread knows (a person, a meme newer than the model), which is what
   * someone types to find it.
   */
  anyTag: z.array(z.string()).default([]),
});
export type EvalExpectation = z.infer<typeof EvalExpectation>;

export interface CaseScore {
  /** 0..1, the mean of the checks that apply to this case. */
  score: number;
  intentHit: boolean | undefined;
  forbiddenHit: string[];
  memeOk: boolean | undefined;
  imageTextOk: boolean | undefined;
  tagOk: boolean | undefined;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function memeMatches(name: string | undefined, accepted: readonly string[]): boolean {
  if (!name) return false;
  const n = norm(name);
  return accepted.some((a) => {
    const x = norm(a);
    return n === x || n.includes(x) || x.includes(n);
  });
}

export function scoreCase(result: EnrichmentResult, expect: EvalExpectation): CaseScore {
  const intents = result.intents.map(norm);
  const intentHit = expect.anyIntent.length ? expect.anyIntent.some((i) => intents.includes(norm(i))) : undefined;
  const forbiddenHit = expect.forbiddenIntents.filter((i) => intents.includes(norm(i)));

  let memeOk: boolean | undefined;
  if (expect.memeNames === null) memeOk = !result.meme || result.meme.confidence < 0.5;
  else if (expect.memeNames) memeOk = memeMatches(result.meme?.name, expect.memeNames);

  let imageTextOk: boolean | undefined;
  if (expect.imageTextIncludes.length) {
    const text = (result.imageText ?? "").toLowerCase();
    imageTextOk = expect.imageTextIncludes.every((s) => text.includes(s.toLowerCase()));
  }

  let tagOk: boolean | undefined;
  if (expect.anyTag.length) {
    const said = [...result.tags, result.meme?.name ?? ""].map(norm).join(" | ");
    tagOk = expect.anyTag.some((t) => said.includes(norm(t)));
  }

  const checks = [intentHit, forbiddenHit.length === 0, memeOk, imageTextOk, tagOk].filter((c): c is boolean => c !== undefined);
  const score = checks.filter(Boolean).length / checks.length;
  return { score, intentHit, forbiddenHit, memeOk, imageTextOk, tagOk };
}

export interface EvalSummary {
  cases: number;
  errors: number;
  meanScore: number;
  intentHitRate: number;
  forbiddenRate: number;
  memeAccuracy: number | undefined;
  imageTextAccuracy: number | undefined;
  /** Share of the cases with a name to find (anyTag) that found it. */
  tagAccuracy: number | undefined;
}

export function summarize(scores: ReadonlyArray<CaseScore | { error: string }>): EvalSummary {
  const ok = scores.filter((s): s is CaseScore => !("error" in s));
  const rate = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : undefined);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  return {
    cases: scores.length,
    errors: scores.length - ok.length,
    // Errors count as zero so a prompt that breaks parsing scores worse, not better.
    meanScore: mean([...ok.map((s) => s.score), ...Array<number>(scores.length - ok.length).fill(0)]),
    intentHitRate: rate(ok.flatMap((s) => (s.intentHit === undefined ? [] : [s.intentHit]))) ?? 0,
    forbiddenRate: rate(ok.map((s) => s.forbiddenHit.length > 0)) ?? 0,
    memeAccuracy: rate(ok.flatMap((s) => (s.memeOk === undefined ? [] : [s.memeOk]))),
    imageTextAccuracy: rate(ok.flatMap((s) => (s.imageTextOk === undefined ? [] : [s.imageTextOk]))),
    tagAccuracy: rate(ok.flatMap((s) => (s.tagOk === undefined ? [] : [s.tagOk]))),
  };
}
