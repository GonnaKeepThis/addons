import {
  type AiProvider,
  type EnrichmentInput,
  type EnrichmentResponse,
  EnrichmentError,
  KEY_WAIT_MS,
} from "@gonnakeepthis/core";
import { buildUserText, extractJson, finalizeOutput, MODEL_OUTPUT_JSON_SCHEMA, PROMPT_VERSION, SYSTEM_PROMPT } from "../prompt";

export const ANTHROPIC_MODELS = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (balanced)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (cheapest)" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (most capable)" },
] as const;

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

/** Models that accept server-side refusal fallbacks. Haiku has none. */
const SUPPORTS_FALLBACK = new Set(["claude-sonnet-5-5", "claude-opus-5-5"]);

export interface AnthropicProviderOptions {
  apiKey: string;
  model?: string;
  /** Injected for tests. */
  fetch?: typeof fetch;
  /** Tries again after an overload, a server error or a dropped connection; default 1. */
  maxRetries?: number;
}

/** The Messages API, called straight with fetch: the SDK added about 400 KB to the worker every time it woke. */
const MESSAGES_URL = "https://api.anthropic.com/v1/messages";

interface ContentBlock {
  type: string;
  text?: string;
}
interface Message {
  content: ContentBlock[];
  stop_reason: string | null;
  usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null };
}

/**
 * Bring-your-own-key Anthropic provider. Runs in the extension, so the key
 * goes straight from the user's browser to the API and nowhere else.
 */
export class AnthropicProvider implements AiProvider {
  readonly id = "anthropic";
  readonly model: string;
  readonly promptVersion = PROMPT_VERSION;
  readonly #options: AnthropicProviderOptions;

  constructor(options: AnthropicProviderOptions) {
    this.model = options.model || DEFAULT_ANTHROPIC_MODEL;
    this.#options = options;
  }

  async enrich(input: EnrichmentInput, signal?: AbortSignal): Promise<EnrichmentResponse> {
    const content = [
      ...input.frames.map((f) => ({ type: "image", source: { type: "base64", media_type: f.mimeType, data: f.data } })),
      { type: "text", text: buildUserText(input) },
    ];
    const fallback = SUPPORTS_FALLBACK.has(this.model);
    const body = JSON.stringify({
      model: this.model,
      max_tokens: 2048,
      // Cached across items: the instructions are identical every call.
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content }],
      // Tagging is a short classification job; low effort keeps it cheap and fast.
      output_config: { effort: "low", format: { type: "json_schema", schema: MODEL_OUTPUT_JSON_SCHEMA } },
      ...(fallback ? { fallbacks: "default" } : {}),
    });
    const message = await this.#post(body, fallback ? ["server-side-fallback-2026-07-01"] : [], signal);

    if (message.stop_reason === "refusal") {
      throw new EnrichmentError("the model declined to describe this item", { retryable: false });
    }
    if (message.stop_reason === "max_tokens") {
      throw new EnrichmentError("the model reply was cut off", { retryable: true });
    }
    const text = message.content.flatMap((b) => (b.type === "text" && b.text ? [b.text] : [])).join("");
    let result;
    try {
      result = finalizeOutput(extractJson(text), input.intentVocabulary);
    } catch (error) {
      throw new EnrichmentError(`unusable model reply: ${(error as Error).message}`, { retryable: true, cause: error });
    }
    const u = message.usage;
    return {
      result,
      usage: {
        inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        outputTokens: u.output_tokens,
      },
    };
  }

  async #post(body: string, betas: string[], signal?: AbortSignal): Promise<Message> {
    const options = this.#options;
    // Called on its own: a fetch called as a method throws "Illegal invocation" in a worker.
    const fetchFn = options.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    const tries = 1 + Math.max(0, options.maxRetries ?? 1);
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await fetchFn(MESSAGES_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": options.apiKey,
            "anthropic-version": "2023-06-01",
            // The user's own key, sent from their browser straight to the API.
            "anthropic-dangerous-direct-browser-access": "true",
            ...(betas.length ? { "anthropic-beta": betas.join(",") } : {}),
          },
          body,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        if (signal?.aborted) throw new EnrichmentError("cancelled", { retryable: true, cause: error });
        if (attempt < tries) {
          await pause(500 * attempt, signal);
          continue;
        }
        throw new EnrichmentError(`Anthropic could not be reached: ${error instanceof Error ? error.message : String(error)}`, { retryable: true, cause: error });
      }
      if (response.ok) {
        try {
          return (await response.json()) as Message;
        } catch (error) {
          if (signal?.aborted) throw new EnrichmentError("cancelled", { retryable: true, cause: error });
          throw new EnrichmentError("Anthropic's answer was not readable", { retryable: true, cause: error });
        }
      }
      // Overloaded (529), a server error, a timeout (408) or a clash (409): once more, after a moment.
      if ((response.status >= 500 || response.status === 408 || response.status === 409) && attempt < tries) {
        await pause(500 * attempt, signal);
        if (signal?.aborted) throw new EnrichmentError("cancelled", { retryable: true });
        continue;
      }
      throw await toEnrichmentError(response);
    }
  }
}

/** Anthropic's error answers, as the queue understands them: permanent, or worth another try (and when). */
async function toEnrichmentError(response: Response): Promise<EnrichmentError> {
  const status = response.status;
  const detail = await response
    .json()
    .then((j: { error?: { message?: string } }) => j?.error?.message)
    .catch(() => undefined);
  const message = detail ? `${status} ${detail}` : `${status}`;
  // A key or an account problem answers every job the same: the queue waits for the person, it fails nothing.
  if (status === 401 || status === 403) return new EnrichmentError("the Anthropic API key was rejected", { retryable: true, connectionWide: true, retryAfterMs: KEY_WAIT_MS });
  if (status === 402 || /credit balance|billing/i.test(detail ?? "")) {
    return new EnrichmentError("the Anthropic account has no credit left (402)", { retryable: true, connectionWide: true, retryAfterMs: KEY_WAIT_MS });
  }
  if (status === 429) {
    const after = Number(response.headers.get("retry-after"));
    return new EnrichmentError("rate limited by Anthropic", { retryable: true, ...(Number.isFinite(after) && after > 0 ? { retryAfterMs: after * 1000 } : {}) });
  }
  if (status === 400 || status === 404 || status === 413 || status === 422) return new EnrichmentError(`Anthropic rejected the request: ${message}`, { retryable: false });
  return new EnrichmentError(`Anthropic API error: ${message}`, { retryable: true });
}

/** A wait that ends early when the request is stopped. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });
}
