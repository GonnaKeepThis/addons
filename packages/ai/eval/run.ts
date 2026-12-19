/**
 * Tagging eval CLI. See README.md next to this file.
 *
 *   tsx eval/run.ts [--provider replay|anthropic|openai] [--model ID] [--record] [--only id,id]
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { AiProvider, EnrichmentInput, EnrichmentResponse, EnrichmentResult, Frame } from "@gonnakeepthis/core";
import {
  AnthropicProvider,
  bytesToBase64,
  DEFAULT_ANTHROPIC_MODEL,
  EvalFixture,
  type EvalReport,
  formatReport,
  OpenAiCompatibleProvider,
  PROMPT_VERSION,
  runEval,
} from "../src/index";

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({
  options: {
    provider: { type: "string", default: "replay" },
    model: { type: "string" },
    record: { type: "boolean", default: false },
    only: { type: "string" },
    from: { type: "string", description: "replay: the recorded set to use, e.g. anthropic__claude-haiku-5-5" },
  },
});

const MIME: Record<string, Frame["mimeType"]> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp" };

async function loadImage(name: string): Promise<Frame | undefined> {
  const mimeType = MIME[extname(name).toLowerCase()];
  if (!mimeType) return undefined;
  try {
    return { mimeType, data: bytesToBase64(new Uint8Array(await readFile(join(here, "images", name)))) };
  } catch {
    return undefined;
  }
}

const recordedRoot = join(here, "recorded", PROMPT_VERSION);
const setName = (p: { id: string; model: string }) => `${p.id}__${p.model.replace(/[^\w.-]+/g, "_")}`;

/** Answers from recorded outputs; the same fixture gets the same answer every time. */
class ReplayProvider implements AiProvider {
  readonly promptVersion = PROMPT_VERSION;
  constructor(
    readonly id: string,
    readonly model: string,
    private readonly dir: string,
    private readonly byContext: Map<string, string>,
  ) {}
  async enrich(input: EnrichmentInput): Promise<EnrichmentResponse> {
    const id = this.byContext.get(JSON.stringify(input.context));
    if (!id) throw new Error("no fixture matches this input");
    const raw = await readFile(join(this.dir, `${id}.json`), "utf8").catch(() => undefined);
    if (!raw) throw new Error(`nothing recorded for ${id}`);
    return { result: JSON.parse(raw) as EnrichmentResult };
  }
}

function liveProvider(): AiProvider {
  if (values.provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("set ANTHROPIC_API_KEY");
    return new AnthropicProvider({ apiKey, model: values.model ?? DEFAULT_ANTHROPIC_MODEL, maxRetries: 3 });
  }
  if (values.provider === "openai") {
    const baseUrl = process.env.OPENAI_BASE_URL;
    if (!baseUrl || !values.model) throw new Error("set OPENAI_BASE_URL and --model");
    return new OpenAiCompatibleProvider({
      id: new URL(baseUrl).hostname,
      baseUrl,
      model: values.model,
      ...(process.env.OPENAI_API_KEY ? { apiKey: process.env.OPENAI_API_KEY } : {}),
    });
  }
  throw new Error(`unknown provider ${values.provider}`);
}

/** Wraps a live provider so each answer is written to the recorded set. */
function recording(provider: AiProvider, byContext: Map<string, string>): AiProvider {
  const dir = join(recordedRoot, setName(provider));
  return {
    id: provider.id,
    model: provider.model,
    promptVersion: provider.promptVersion,
    async enrich(input, signal) {
      const response = await provider.enrich(input, signal);
      const id = byContext.get(JSON.stringify(input.context));
      if (id) {
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, `${id}.json`), `${JSON.stringify(response.result, null, 2)}\n`);
      }
      return response;
    },
  };
}

async function main() {
  const all = EvalFixture.array().parse(JSON.parse(await readFile(join(here, "fixtures.json"), "utf8")));
  const only = values.only?.split(",");
  const fixtures = only ? all.filter((f) => only.includes(f.id)) : all;
  const byContext = new Map(fixtures.map((f) => [JSON.stringify({ ...f.context }), f.id]));

  let provider: AiProvider;
  if (values.provider === "replay") {
    const sets = await readdir(recordedRoot).catch(() => [] as string[]);
    const chosen = values.from ?? sets.sort()[0];
    if (!chosen) {
      console.error(`No recorded outputs for ${PROMPT_VERSION}. Run once with --provider anthropic --record (needs a key).`);
      process.exit(1);
    }
    const [id = "replay", ...model] = chosen.split("__");
    provider = new ReplayProvider(id, model.join("__"), join(recordedRoot, chosen), byContext);
  } else {
    provider = liveProvider();
    if (values.record) provider = recording(provider, byContext);
  }

  const report = await runEval(fixtures, provider, loadImage);
  // Keyed by provider and model only, so a run after a prompt edit is
  // compared with the last run before it.
  const reportPath = join(here, "reports", `${setName(provider)}.json`);
  const previous = (await readFile(reportPath, "utf8").then(JSON.parse).catch(() => undefined)) as EvalReport | undefined;
  if (previous && previous.promptVersion !== report.promptVersion) console.log(`compared with ${previous.promptVersion}, run ${previous.ranAt}`);
  console.log(formatReport(report, previous));
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nreport: ${reportPath}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
