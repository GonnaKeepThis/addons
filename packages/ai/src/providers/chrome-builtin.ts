import {
  type AiProvider,
  type EnrichmentInput,
  type EnrichmentResponse,
  EnrichmentError,
} from "@gonnakeepthis/core";
import { buildUserText, extractJson, finalizeOutput, MODEL_OUTPUT_JSON_SCHEMA, PROMPT_VERSION, SYSTEM_PROMPT } from "../prompt";

/**
 * Chrome's built-in model (Gemini Nano, the Prompt API). Free and on-device,
 * but small: expect weaker meme recognition than a hosted model. Only the
 * shape below is relied on, so the API can be absent (Firefox, older Chrome).
 */
interface PromptSession {
  prompt(
    input: Array<{ role: "user"; content: Array<{ type: "text" | "image"; value: string | Blob }> }>,
    options?: { responseConstraint?: unknown; signal?: AbortSignal },
  ): Promise<string>;
  destroy(): void;
}
interface LanguageModelStatic {
  availability(options?: unknown): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(options?: unknown): Promise<PromptSession>;
}

const MODEL_OPTIONS = {
  expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }],
  expectedOutputs: [{ type: "text", languages: ["en"] }],
};

function languageModel(): LanguageModelStatic | undefined {
  return (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
}

export type BuiltinAvailability = "unsupported" | "unavailable" | "downloadable" | "downloading" | "available";

export async function chromeBuiltinAvailability(): Promise<BuiltinAvailability> {
  const lm = languageModel();
  if (!lm) return "unsupported";
  try {
    return await lm.availability(MODEL_OPTIONS);
  } catch {
    return "unavailable";
  }
}

/**
 * Asks the browser to fetch its model, on the person's click: call it inside
 * the click, before anything is awaited, or the browser refuses (a download
 * needs the person's gesture). `progress` gets 0 to 1. Resolves once the
 * model is here.
 */
export async function downloadChromeBuiltin(progress?: (fraction: number) => void): Promise<void> {
  const lm = languageModel();
  if (!lm) throw new Error("the browser on this device has no model of its own");
  const session = await lm.create({
    ...MODEL_OPTIONS,
    monitor(m: EventTarget) {
      m.addEventListener("downloadprogress", (e) => progress?.((e as Event & { loaded?: number }).loaded ?? 0));
    },
  });
  session.destroy();
}

function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export class ChromeBuiltinProvider implements AiProvider {
  readonly id = "chrome-builtin";
  readonly model = "gemini-nano";
  readonly promptVersion = PROMPT_VERSION;

  async enrich(input: EnrichmentInput, signal?: AbortSignal): Promise<EnrichmentResponse> {
    const lm = languageModel();
    if (!lm) throw new EnrichmentError("this browser has no built-in model", { retryable: false });
    let session: PromptSession;
    try {
      session = await lm.create({ ...MODEL_OPTIONS, initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }] });
    } catch (error) {
      throw new EnrichmentError(`the built-in model is not ready: ${(error as Error).message}`, { retryable: true, cause: error });
    }
    try {
      const text = await session.prompt(
        [
          {
            role: "user",
            content: [
              // Nano is slow on many frames; one is enough for it.
              ...input.frames.slice(0, 1).map((f) => ({ type: "image" as const, value: base64ToBlob(f.data, f.mimeType) })),
              { type: "text" as const, value: buildUserText(input) },
            ],
          },
        ],
        { responseConstraint: MODEL_OUTPUT_JSON_SCHEMA, ...(signal ? { signal } : {}) },
      );
      return { result: finalizeOutput(extractJson(text), input.intentVocabulary) };
    } catch (error) {
      if (error instanceof EnrichmentError) throw error;
      throw new EnrichmentError(`built-in model failed: ${(error as Error).message}`, { retryable: true, cause: error });
    } finally {
      session.destroy();
    }
  }
}
