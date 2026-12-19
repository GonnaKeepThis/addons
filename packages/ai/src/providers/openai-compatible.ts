import {
  type AiProvider,
  type EnrichmentInput,
  type EnrichmentResponse,
  EnrichmentError,
  KEY_WAIT_MS,
} from "@gonnakeepthis/core";
import { buildUserText, extractJson, finalizeOutput, MODEL_OUTPUT_JSON_SCHEMA, PROMPT_VERSION, SYSTEM_PROMPT } from "../prompt";

/** Presets for the OpenAI chat-completions dialect. Any compatible server works with "custom". */
export const OPENAI_COMPATIBLE_PRESETS = {
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-5.5", needsKey: true },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-5-mini", needsKey: true },
  ollama: { label: "Ollama (local)", baseUrl: "http://localhost:11434/v1", model: "gemma3", needsKey: false },
  custom: { label: "Custom", baseUrl: "", model: "", needsKey: false },
} as const;
export type OpenAiPreset = keyof typeof OPENAI_COMPATIBLE_PRESETS;

/**
 * How to ask for JSON. "schema" is constrained decoding (OpenAI, OpenRouter
 * for most models); "object" is plain JSON mode; "none" relies on the prompt,
 * for small local servers that reject both.
 */
export type JsonMode = "schema" | "object" | "none";

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  jsonMode?: JsonMode;
  /** Label used as the provider id on stored records, e.g. "openrouter". */
  id?: string;
  /** Headers sent with every call besides the key (an endpoint may want the job named). */
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

interface ChatCompletion {
  choices?: Array<{ message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class OpenAiCompatibleProvider implements AiProvider {
  readonly id: string;
  readonly model: string;
  readonly promptVersion = PROMPT_VERSION;
  readonly #options: OpenAiCompatibleOptions;

  constructor(options: OpenAiCompatibleOptions) {
    if (!options.baseUrl) throw new Error("a base URL is required");
    if (!options.model) throw new Error("a model is required");
    this.id = options.id ?? "openai-compatible";
    this.model = options.model;
    this.#options = options;
  }

  async enrich(input: EnrichmentInput, signal?: AbortSignal): Promise<EnrichmentResponse> {
    const { baseUrl, apiKey, jsonMode = "schema" } = this.#options;
    const doFetch = this.#options.fetch ?? fetch;
    const userText =
      jsonMode === "schema"
        ? buildUserText(input)
        : `${buildUserText(input)}\n\nReply with only a JSON object matching this schema:\n${JSON.stringify(MODEL_OUTPUT_JSON_SCHEMA)}`;

    const body = {
      model: this.model,
      max_tokens: 1024,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            ...input.frames.map((f) => ({ type: "image_url", image_url: { url: `data:${f.mimeType};base64,${f.data}` } })),
            { type: "text", text: userText },
          ],
        },
      ],
      ...(jsonMode === "schema"
        ? { response_format: { type: "json_schema", json_schema: { name: "reaction_tags", strict: true, schema: MODEL_OUTPUT_JSON_SCHEMA } } }
        : jsonMode === "object"
          ? { response_format: { type: "json_object" } }
          : {}),
    };

    let response: Response;
    try {
      response = await doFetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
          // OpenRouter attribution headers; ignored elsewhere.
          "x-title": "GonnaKeepThis",
          ...this.#options.headers,
        },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // A fetch that already said what went wrong (one a build's extras bring) is taken at its word.
      if (error instanceof EnrichmentError) throw error;
      throw new EnrichmentError(`could not reach ${baseUrl}: ${(error as Error).message}`, { retryable: true, cause: error });
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      const status = response.status;
      const retryAfter = Number(response.headers.get("retry-after"));
      // A key or an account problem answers every job the same: the queue waits for the person, it fails nothing.
      // A 403 can also be one input refused (a gateway's content check): only one about the key is everyone's.
      const aboutKey = status === 401 || status === 402 || (status === 403 && /key|auth|permission|credential|unauthori[sz]ed|forbidden.*account|credit|billing/i.test(detail));
      if (aboutKey) {
        throw new EnrichmentError(status === 402 ? `the account has no credit left (402): ${detail}` : "the API key was rejected", {
          retryable: true,
          connectionWide: true,
          retryAfterMs: KEY_WAIT_MS,
        });
      }
      const retryable = status === 408 || status === 409 || status === 429 || status >= 500;
      throw new EnrichmentError(`HTTP ${status} from ${baseUrl}: ${detail}`, {
        retryable,
        ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterMs: retryAfter * 1000 } : {}),
      });
    }

    const data = (await response.json()) as ChatCompletion;
    const choice = data.choices?.[0];
    if (choice?.message?.refusal) {
      throw new EnrichmentError(`the model declined: ${choice.message.refusal}`, { retryable: false });
    }
    // The provider's content rules stopped the answer: asking again gets the same.
    if (choice?.finish_reason === "content_filter") {
      throw new EnrichmentError("the model declined: the provider's content rules stopped it", { retryable: false });
    }
    const text = choice?.message?.content ?? "";
    let result;
    try {
      result = finalizeOutput(extractJson(text), input.intentVocabulary);
    } catch (error) {
      throw new EnrichmentError(`unusable model reply: ${(error as Error).message}`, { retryable: true, cause: error });
    }
    return {
      result,
      ...(data.usage
        ? { usage: { inputTokens: data.usage.prompt_tokens ?? 0, outputTokens: data.usage.completion_tokens ?? 0 } }
        : {}),
    };
  }
}
