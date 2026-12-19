import { type AiProvider, CaptureContext, type EnrichmentResult, type Frame } from "@gonnakeepthis/core";
import { z } from "zod";
import { INTENT_VOCABULARY } from "./prompt";
import { type CaseScore, EvalExpectation, type EvalSummary, scoreCase, summarize } from "./scoring";

export const EvalFixture = z.object({
  id: z.string(),
  note: z.string().optional(),
  media: z.object({
    mimeType: z.string(),
    animated: z.boolean(),
    width: z.number().optional(),
    height: z.number().optional(),
    durationMs: z.number().optional(),
  }),
  source: z.object({ site: z.string(), community: z.string().optional() }),
  context: CaptureContext,
  expect: EvalExpectation,
  /** File name in eval/images. Optional: absent files skip the image checks. */
  image: z.string().optional(),
  /** Checks that only make sense when the model saw the image. */
  imageExpect: EvalExpectation.pick({ memeNames: true, imageTextIncludes: true }).partial().optional(),
  /** Only check that a valid answer comes back. */
  schemaOnly: z.boolean().default(false),
});
export type EvalFixture = z.infer<typeof EvalFixture>;

export interface EvalRow {
  id: string;
  hasImage: boolean;
  result?: EnrichmentResult;
  score?: CaseScore;
  error?: string;
  ms: number;
}

export interface EvalReport {
  promptVersion: string;
  provider: string;
  model: string;
  ranAt: string;
  summary: EvalSummary;
  rows: EvalRow[];
}

/** Runs every fixture through the provider and scores it. Never throws on a single case. */
export async function runEval(
  fixtures: readonly EvalFixture[],
  provider: AiProvider,
  loadImage: (name: string) => Promise<Frame | undefined> = async () => undefined,
): Promise<EvalReport> {
  const rows: EvalRow[] = [];
  for (const f of fixtures) {
    const started = Date.now();
    const frame = f.image ? await loadImage(f.image) : undefined;
    try {
      const { result } = await provider.enrich({
        frames: frame ? [frame] : [],
        context: { ...f.context },
        media: stripUndefined(f.media),
        source: stripUndefined(f.source),
        intentVocabulary: INTENT_VOCABULARY,
      });
      const expect: EvalExpectation = f.schemaOnly
        ? { anyIntent: [], forbiddenIntents: [], imageTextIncludes: [], anyTag: [] }
        : frame && f.imageExpect
          ? {
              ...f.expect,
              ...(f.imageExpect.memeNames !== undefined ? { memeNames: f.imageExpect.memeNames } : {}),
              imageTextIncludes: f.imageExpect.imageTextIncludes ?? f.expect.imageTextIncludes,
            }
          : f.expect;
      rows.push({ id: f.id, hasImage: !!frame, result, score: scoreCase(result, expect), ms: Date.now() - started });
    } catch (error) {
      rows.push({ id: f.id, hasImage: !!frame, error: error instanceof Error ? error.message : String(error), ms: Date.now() - started });
    }
  }
  return {
    promptVersion: provider.promptVersion,
    provider: provider.id,
    model: provider.model,
    ranAt: new Date().toISOString(),
    summary: summarize(rows.map((r) => r.score ?? { error: r.error ?? "no result" })),
    rows,
  };
}

const pct = (x: number | undefined) => (x === undefined ? "  n/a" : `${(x * 100).toFixed(0).padStart(4)}%`);

/** Plain-text table with a delta column against an earlier report. */
export function formatReport(report: EvalReport, previous?: EvalReport): string {
  const prevRows = new Map(previous?.rows.map((r) => [r.id, r]));
  const lines = [`${report.provider} / ${report.model} / ${report.promptVersion}`, ""];
  for (const row of report.rows) {
    const before = prevRows.get(row.id)?.score?.score;
    const now = row.score?.score;
    const delta = before !== undefined && now !== undefined && before !== now ? `  (${now > before ? "+" : ""}${((now - before) * 100).toFixed(0)})` : "";
    const detail = row.error
      ? `ERROR ${row.error}`
      : `${row.result?.intents.join(", ")}${row.result?.meme ? ` | meme: ${row.result.meme.name}` : ""}`;
    lines.push(`${pct(now ?? 0)}${delta.padEnd(7)} ${row.id.padEnd(20)} ${detail}`);
  }
  const s = report.summary;
  const p = previous?.summary;
  const cmp = (key: keyof EvalSummary) => {
    const a = s[key] as number | undefined;
    const b = p?.[key] as number | undefined;
    return `${pct(a)}${b !== undefined && a !== undefined && a !== b ? ` (was ${pct(b).trim()})` : ""}`;
  };
  lines.push(
    "",
    `mean score ${cmp("meanScore")}  intent hit ${cmp("intentHitRate")}  wrong intent ${cmp("forbiddenRate")}  meme ${cmp("memeAccuracy")}  text ${cmp("imageTextAccuracy")}  names ${cmp("tagAccuracy")}  errors ${s.errors}/${s.cases}`,
  );
  return lines.join("\n");
}

function stripUndefined<T extends object>(o: T): { [K in keyof T]-?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as never;
}
