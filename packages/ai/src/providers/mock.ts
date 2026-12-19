import type { AiProvider, EnrichmentInput, EnrichmentResponse } from "@gonnakeepthis/core";
import { finalizeOutput, type ModelOutput, PROMPT_VERSION } from "../prompt";

/**
 * Answers from a function instead of a model. Used by tests and by the eval
 * harness in replay mode, where answers are recorded model outputs.
 */
export class MockProvider implements AiProvider {
  readonly id: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly calls: EnrichmentInput[] = [];
  readonly #answer: (input: EnrichmentInput) => ModelOutput | Promise<ModelOutput>;

  constructor(
    answer: (input: EnrichmentInput) => ModelOutput | Promise<ModelOutput>,
    options: { id?: string; model?: string; promptVersion?: string } = {},
  ) {
    this.#answer = answer;
    this.id = options.id ?? "mock";
    this.model = options.model ?? "mock-1";
    this.promptVersion = options.promptVersion ?? PROMPT_VERSION;
  }

  async enrich(input: EnrichmentInput): Promise<EnrichmentResponse> {
    this.calls.push(input);
    const raw = await this.#answer(input);
    return { result: finalizeOutput(raw, input.intentVocabulary), usage: { inputTokens: 1000, outputTokens: 150 } };
  }
}
