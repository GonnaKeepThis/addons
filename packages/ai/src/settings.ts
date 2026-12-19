import type { AiProvider } from "@gonnakeepthis/core";
import { z } from "zod";
import { AnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from "./providers/anthropic";
import { ChromeBuiltinProvider } from "./providers/chrome-builtin";
import { OPENAI_COMPATIBLE_PRESETS, OpenAiCompatibleProvider } from "./providers/openai-compatible";

/** Gemini through its OpenAI-compatible endpoint. */
export const GEMINI_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
export const DEFAULT_GEMINI_TAGGING_MODEL = "gemini-flash-latest";

const text = z.string().catch("");

/**
 * Every AI key, one per provider, whatever job uses it: tagging, the picture
 * tools in Make, translation. A key is sent only to the provider it belongs
 * to; it reaches the user's other browsers only when settings sync is on, the
 * library is end-to-end encrypted and the user said yes
 * (apps/extension/lib/settings-sync.ts).
 */
export const AiKeys = z.object({
  anthropic: text.default(""),
  /** The OpenAI-compatible route: OpenRouter, OpenAI or the user's own server. */
  openai: text.default(""),
  gemini: text.default(""),
  fal: text.default(""),
});
export type AiKeys = z.infer<typeof AiKeys>;
export type AiKeyId = keyof AiKeys;
const NO_KEYS: AiKeys = { anthropic: "", openai: "", gemini: "", fal: "" };

/**
 * The sources an AI outside this device reads keeps from, until the person
 * says otherwise: Reddit. Chats, the person's own files and every other site
 * start off (apps/extension/lib/ai-core/reads.ts has the rule).
 */
export const DEFAULT_READS: readonly string[] = ["reddit"];

/**
 * All AI settings, in one stored record (the extension's "aiSettings"). A
 * field that cannot be read falls back on its own, so one bad value never
 * costs the keys beside it.
 */
export const AiSettings = z.object({
  // "cloud" was the retired matching service; a browser that had it picked reads as off. So does
  // "hosted", a value a few test builds of 7 Dec 2026 stored; nothing has written it since.
  // "extra" is the AI connection a build's extras bring (apps/extension lib/extras): a value of the
  // settings in memory only, never stored (toStoredAi), since a build without it would lose it.
  provider: z
    .preprocess((v) => (v === "cloud" || v === "hosted" ? "off" : v), z.enum(["off", "anthropic", "openai-compatible", "chrome-builtin", "gemini", "extra"]))
    .catch("off")
    .default("off"),
  anthropic: z.object({ model: z.string().catch(DEFAULT_ANTHROPIC_MODEL).default(DEFAULT_ANTHROPIC_MODEL) }).catch({ model: DEFAULT_ANTHROPIC_MODEL }).default({ model: DEFAULT_ANTHROPIC_MODEL }),
  openaiCompatible: z
    .object({
      preset: z.enum(["openrouter", "openai", "ollama", "custom"]).catch("openrouter").default("openrouter"),
      baseUrl: z.string().catch(OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl).default(OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl),
      model: z.string().catch(OPENAI_COMPATIBLE_PRESETS.openrouter.model).default(OPENAI_COMPATIBLE_PRESETS.openrouter.model),
      jsonMode: z.enum(["schema", "object", "none"]).catch("schema").default("schema"),
    })
    .catch({ preset: "openrouter", baseUrl: OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl, model: OPENAI_COMPATIBLE_PRESETS.openrouter.model, jsonMode: "schema" })
    .default({ preset: "openrouter", baseUrl: OPENAI_COMPATIBLE_PRESETS.openrouter.baseUrl, model: OPENAI_COMPATIBLE_PRESETS.openrouter.model, jsonMode: "schema" }),
  /** Gemini tagging uses the one Gemini key (keys.gemini). */
  gemini: z.object({ model: z.string().catch(DEFAULT_GEMINI_TAGGING_MODEL).default(DEFAULT_GEMINI_TAGGING_MODEL) }).catch({ model: DEFAULT_GEMINI_TAGGING_MODEL }).default({ model: DEFAULT_GEMINI_TAGGING_MODEL }),
  /**
   * With no connection chosen for tagging, the browser's own model tags on
   * any device that has it ready (Chrome, once its model is downloaded).
   * Nothing leaves the device and nothing is billed, so it is on until the
   * person turns tagging off.
   */
  ownModel: z.boolean().catch(true).default(true),
  /** Enrich every new save automatically. Off by default: enrichment costs money. */
  autoEnrich: z.boolean().catch(false).default(false),
  /**
   * Sources switched on for reading: "reddit", "bluesky", "chats", "files",
   * "site:<host>". A keep from any other source is not sent by itself.
   */
  reads: z.array(z.string()).catch([...DEFAULT_READS]).default([...DEFAULT_READS]),
  keys: AiKeys.catch(NO_KEYS).default(NO_KEYS),
  pictures: z
    .object({
      /** Provider the picture tools try first when several have keys; absent: the built-in order. */
      // "extra" in memory only, like the provider; any other value (an older "hosted") reads as none.
      prefer: z.enum(["gemini", "fal", "openrouter", "extra"]).optional().catch(undefined),
    })
    .catch({})
    .default({}),
});
export type AiSettings = z.infer<typeof AiSettings>;

export const DEFAULT_AI_SETTINGS: AiSettings = AiSettings.parse({});

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * Reads the stored record. Before one store (Dec 2026) the tagging keys sat
 * inside their provider's settings and the picture keys in a second record
 * ("aiEditSettings"): a record without `keys` is read from there.
 */
export function parseAiSettings(raw: unknown, legacyPictures?: unknown): AiSettings {
  const o = record(raw);
  let input: Record<string, unknown> = o;
  if (!o.keys || typeof o.keys !== "object") {
    const e = record(legacyPictures);
    input = {
      ...o,
      keys: {
        anthropic: str(record(o.anthropic).apiKey),
        openai: str(record(o.openaiCompatible).apiKey),
        gemini: str(record(e.gemini).apiKey),
        fal: str(record(e.fal).apiKey),
      },
      ...(e.prefer !== undefined ? { pictures: { prefer: e.prefer } } : {}),
    };
  }
  const parsed = AiSettings.safeParse(input);
  return parsed.success ? parsed.data : DEFAULT_AI_SETTINGS;
}

/**
 * The record as stored: the settings, plus a copy of the tagging keys where
 * builds from before one store read them (an older signed build installed on
 * the same browser must not see its keys gone, or its settings sync would
 * remove them everywhere). The copy is written, never read.
 */
export function toStoredAi(s: AiSettings): Record<string, unknown> {
  // "extra" is never stored here: builds that do not know it would lose the record or turn it off everywhere.
  // The extras keep the choice of their connection under keys of their own.
  const { prefer, ...pictures } = s.pictures;
  return {
    ...s,
    provider: s.provider === "extra" ? "off" : s.provider,
    pictures: prefer && prefer !== "extra" ? { ...pictures, prefer } : pictures,
    anthropic: { ...s.anthropic, apiKey: s.keys.anthropic },
    openaiCompatible: { ...s.openaiCompatible, apiKey: s.keys.openai },
  };
}

/** The same copy for the old picture-key record ("aiEditSettings"). */
export function legacyPictureRecord(s: AiSettings): Record<string, unknown> {
  // Builds from before Dec 7 parse `prefer` strictly: a value they don't know would hide every picture key.
  const prefer = s.pictures.prefer === "extra" ? undefined : s.pictures.prefer;
  return { gemini: { apiKey: s.keys.gemini }, fal: { apiKey: s.keys.fal }, ...(prefer ? { prefer } : {}) };
}

/** The OpenRouter key, when the OpenAI-compatible route is OpenRouter. It serves tagging and the picture tools. */
export function openRouterKeyOf(s: AiSettings): string | undefined {
  return s.openaiCompatible.preset === "openrouter" && s.keys.openai.trim() ? s.keys.openai.trim() : undefined;
}

/**
 * The provider the settings describe, or undefined when AI is off or not
 * configured. The extras' connection ("extra") is theirs to make: undefined here.
 */
export function createProvider(settings: AiSettings, fetchFn?: typeof fetch): AiProvider | undefined {
  switch (settings.provider) {
    case "anthropic":
      if (!settings.keys.anthropic.trim()) return undefined;
      return new AnthropicProvider({
        apiKey: settings.keys.anthropic.trim(),
        model: settings.anthropic.model,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      });
    case "openai-compatible": {
      const o = settings.openaiCompatible;
      if (!o.baseUrl.trim() || !o.model.trim()) return undefined;
      const apiKey = settings.keys.openai.trim();
      if (OPENAI_COMPATIBLE_PRESETS[o.preset].needsKey && !apiKey) return undefined;
      return new OpenAiCompatibleProvider({
        id: o.preset === "custom" ? "openai-compatible" : o.preset,
        baseUrl: o.baseUrl.trim(),
        model: o.model.trim(),
        jsonMode: o.jsonMode,
        ...(apiKey ? { apiKey } : {}),
        ...(fetchFn ? { fetch: fetchFn } : {}),
      });
    }
    case "chrome-builtin":
      return new ChromeBuiltinProvider();
    case "gemini": {
      const key = settings.keys.gemini.trim();
      if (!key || !settings.gemini.model.trim()) return undefined;
      return new OpenAiCompatibleProvider({
        id: "gemini",
        baseUrl: GEMINI_OPENAI_BASE,
        model: settings.gemini.model.trim(),
        jsonMode: "object",
        apiKey: key,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      });
    }
    default:
      return undefined;
  }
}

/**
 * Host-permission pattern the provider needs, requested when the user saves
 * settings.
 */
export function providerOrigin(settings: AiSettings): string | undefined {
  return providerOrigins(settings)[0];
}

/** Every origin the configured provider talks to. */
export function providerOrigins(settings: AiSettings): string[] {
  const one = originOf(
    settings.provider === "anthropic"
      ? "https://api.anthropic.com/"
      : settings.provider === "openai-compatible"
        ? settings.openaiCompatible.baseUrl
        : settings.provider === "gemini"
          ? GEMINI_OPENAI_BASE
          : undefined,
  );
  return one ? [one] : [];
}

function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return undefined;
  }
}

/** USD per million tokens, for the running cost estimate. Unknown models show tokens only. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-opus-5-5": { input: 4, output: 20 },
  // The alias follows Google's current Flash; priced at its listed rate in Dec 2026, so the estimate errs high if the alias moves to a cheaper one.
  "gemini-flash-latest": { input: 0.75, output: 3.75 },
};

export function estimateCostUsd(model: string, usage: { inputTokens: number; outputTokens: number }): number | undefined {
  const price = PRICES[model];
  if (!price) return undefined;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}

/**
 * Rough tokens for one item before sending: image tokens are about
 * width*height/750 after the API downscales to at most ~1.15 megapixels,
 * plus the instructions, the conversation and the reply.
 */
export function estimateItemTokens(width = 800, height = 800, frames = 1): { inputTokens: number; outputTokens: number } {
  const scale = Math.min(1, Math.sqrt(1_150_000 / Math.max(1, width * height)));
  const imageTokens = Math.ceil((width * scale * height * scale) / 750) * frames;
  return { inputTokens: imageTokens + 1200, outputTokens: 250 };
}
