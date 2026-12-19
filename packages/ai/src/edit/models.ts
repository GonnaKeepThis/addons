import type { PromptFamily } from "./actions";
import type { FalImageField } from "./engines";
import type { EditProviderId } from "./types";

/**
 * Image-editing models we have recipes for. Prices are list prices for one
 * ~1 megapixel result, checked 2026-12-02; the provider's own figure wins
 * when it reports one (OpenRouter does). `checked: false` marks ids taken
 * from search results that still need one live call before shipping.
 */
export interface EditModel {
  provider: EditProviderId;
  model: string;
  label: string;
  family: PromptFamily;
  /** Most pictures in one call. */
  maxInputs: number;
  /** USD for one result around 1 MP. */
  usdPerImage: number;
  /** USD added for each picture sent in. */
  usdPerInput?: number;
  /** Prices per megapixel of output rather than per image. */
  perMegapixel?: boolean;
  /** Can give a see-through background. */
  transparency?: boolean;
  /** Takes a mask of the area to change. */
  mask?: boolean;
  /** Takes an output shape (extend). */
  aspect?: boolean;
  /** fal: how the endpoint names its picture input. */
  falImageField?: FalImageField;
  /** What it is best at, for the picker. */
  goodAt: string;
  checked: boolean;
  /** Paid from a monthly share, not a key: priced as a share of the month, never in dollars. */
  allowance?: boolean;
}

/**
 * Picture models a build's extras bring, on their own connection ("extra"):
 * handed to the functions below by the caller, never kept here.
 */
export interface ExtraEditModels {
  /** Its models; each with provider "extra". */
  models: readonly EditModel[];
  /** Per action, the model it runs first; an action left out has none on it. */
  defaults: Readonly<Record<string, string>>;
  /** Its stronger model for a second try. */
  sharper?: string;
}

export const EDIT_MODELS: readonly EditModel[] = [
  // Gemini API direct (AI Studio key). CORS from an extension origin tested 2026-12-02.
  { provider: "gemini", model: "gemini-nano-banana-2.1", label: "Nano Banana 2.1", family: "gemini", maxInputs: 14, usdPerImage: 0.034, usdPerInput: 0.002, aspect: true, goodAt: "Everyday edits, combining many pictures, cheap", checked: true },
  { provider: "gemini", model: "gemini-3-pro-image", label: "Nano Banana Pro", family: "gemini", maxInputs: 14, usdPerImage: 0.134, usdPerInput: 0.001, aspect: true, goodAt: "Hardest edits and lettering, slower", checked: true },
  // fal (fal key).
  { provider: "fal", model: "fal-ai/qwen-image-edit-2511", label: "Qwen Image Edit", family: "qwen", maxInputs: 3, usdPerImage: 0.03, perMegapixel: true, falImageField: "image_urls", goodAt: "Exact text: swaps a caption and keeps the lettering", checked: false },
  { provider: "fal", model: "fal-ai/flux-pro/kontext", label: "FLUX Kontext Pro", family: "kontext", maxInputs: 1, usdPerImage: 0.04, aspect: true, falImageField: "image_url", goodAt: "Clean local edits that leave the rest alone", checked: false },
  { provider: "fal", model: "fal-ai/flux-pro/kontext/max/multi", label: "FLUX Kontext Max (several)", family: "kontext", maxInputs: 4, usdPerImage: 0.08, aspect: true, falImageField: "image_urls", goodAt: "Putting things from several pictures together", checked: false },
  { provider: "fal", model: "bria/rmbg-3", label: "Bria background removal", family: "generic", maxInputs: 1, usdPerImage: 0.018, transparency: true, falImageField: "image_url", goodAt: "Cut-outs with clean edges", checked: false },
  // OpenRouter (key from OpenRouter sign-in). Slugs follow its catalogue; listed live at runtime too.
  { provider: "openrouter", model: "google/gemini-nano-banana-2.1", label: "Nano Banana 2.1 (OpenRouter)", family: "gemini", maxInputs: 14, usdPerImage: 0.034, usdPerInput: 0.002, aspect: true, goodAt: "Same as direct, on your OpenRouter credit", checked: false },
  { provider: "openrouter", model: "qwen/qwen-image-3", label: "Qwen Image 3 (OpenRouter)", family: "qwen", maxInputs: 3, usdPerImage: 0.03, usdPerInput: 0.003, goodAt: "Text edits on your OpenRouter credit", checked: false },
];

/** Which model each built-in action uses first, per provider the user has a key for. */
export const ACTION_DEFAULTS: Record<string, Partial<Record<EditProviderId, string>>> = {
  translate: { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/qwen-image-edit-2511", openrouter: "qwen/qwen-image-3" },
  restyle: { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/flux-pro/kontext", openrouter: "google/gemini-nano-banana-2.1" },
  // Upscaling needs a dedicated upscaler; picked after a live check of fal's.
  upscale: {},
  "change-caption": { fal: "fal-ai/qwen-image-edit-2511", gemini: "gemini-nano-banana-2.1", openrouter: "qwen/qwen-image-3" },
  "erase-text": { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/flux-pro/kontext", openrouter: "google/gemini-nano-banana-2.1" },
  "fix-area": { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/flux-pro/kontext", openrouter: "google/gemini-nano-banana-2.1" },
  "cut-out": { fal: "bria/rmbg-3" },
  extend: { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/flux-pro/kontext", openrouter: "google/gemini-nano-banana-2.1" },
  combine: { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/flux-pro/kontext/max/multi", openrouter: "google/gemini-nano-banana-2.1" },
  ask: { gemini: "gemini-nano-banana-2.1", fal: "fal-ai/flux-pro/kontext", openrouter: "google/gemini-nano-banana-2.1" },
};

/** The stronger model each provider has for a second try (lettering, hard edits). */
const SHARPER: Partial<Record<EditProviderId, string>> = { gemini: "gemini-3-pro-image" };

/** The models, defaults and stronger model of every provider, the extras' among them. */
const sharperOf = (extra: ExtraEditModels | undefined): Partial<Record<EditProviderId, string>> => (extra?.sharper ? { ...SHARPER, extra: extra.sharper } : SHARPER);
const defaultsOf = (actionId: string, extra: ExtraEditModels | undefined): Partial<Record<EditProviderId, string>> => {
  const own = ACTION_DEFAULTS[actionId] ?? (actionId.startsWith("custom:") ? ACTION_DEFAULTS.ask! : {});
  const theirs = extra?.defaults[actionId] ?? (actionId.startsWith("custom:") ? extra?.defaults.ask : undefined);
  return theirs ? { ...own, extra: theirs } : own;
};

/**
 * The model a "Try sharper" runs on after `current`: the same provider's
 * stronger one, else any keyed provider's. None when `current` is already one.
 */
export function sharperModel(current: EditModel, keyed: readonly EditProviderId[], extra?: ExtraEditModels): EditModel | undefined {
  const sharper = sharperOf(extra);
  if (Object.values(sharper).includes(current.model)) return undefined;
  for (const p of [current.provider, ...PROVIDER_ORDER]) {
    const id = keyed.includes(p) ? sharper[p] : undefined;
    const m = id ? findModel(p, id, extra) : undefined;
    if (m) return m;
  }
  return undefined;
}

/** Order tried when several keys are set and the user has picked no favourite. A key of the person's own comes before the extras' connection. */
const PROVIDER_ORDER: readonly EditProviderId[] = ["gemini", "fal", "openrouter", "extra"];

export function findModel(provider: string, model: string, extra?: ExtraEditModels): EditModel | undefined {
  return [...EDIT_MODELS, ...(extra?.models ?? [])].find((m) => m.provider === provider && m.model === model);
}

/** The model an action runs on, given which providers have keys. */
export function pickModel(actionId: string, keyed: readonly EditProviderId[], prefer?: EditProviderId, extra?: ExtraEditModels): EditModel | undefined {
  const defaults = defaultsOf(actionId, extra);
  const order = prefer ? [prefer, ...PROVIDER_ORDER.filter((p) => p !== prefer)] : PROVIDER_ORDER;
  for (const p of order) {
    if (!keyed.includes(p)) continue;
    const id = defaults[p];
    const m = id ? findModel(p, id, extra) : undefined;
    if (m) return m;
  }
  return undefined;
}

/** List-price estimate shown on the Run button, before anything is sent. 0 on a monthly share (allowance): see shareLine. */
export function estimateEditUsd(m: EditModel, inputs: number, outputMegapixels = 1, results = 1): number {
  if (m.allowance) return 0;
  const out = m.perMegapixel ? m.usdPerImage * Math.max(1, outputMegapixels) : m.usdPerImage;
  return out * results + (m.usdPerInput ?? 0) * inputs;
}

/** What one run on a monthly share takes from the month, in words, from that share (0 to 1). */
export function shareLine(share: number | undefined): string {
  if (share === undefined || !Number.isFinite(share) || share <= 0) return "from this month's AI";
  const pct = share * 100;
  if (pct < 1) return "under 1% of this month's AI";
  return `about ${pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct)}% of this month's AI`;
}

export function formatUsd(usd: number): string {
  if (usd < 0.01) return "under 1¢";
  if (usd < 1) return `${Math.round(usd * 100)}¢`;
  return `$${usd.toFixed(2)}`;
}

// ---------------------------------------------------------------- fal schemas

/** A model parameter the "More options" form can show, read from fal's OpenAPI schema. */
export interface ParamSpec {
  key: string;
  type: "string" | "number" | "integer" | "boolean" | "enum";
  title: string;
  description?: string;
  default?: string | number | boolean;
  choices?: Array<string | number>;
  min?: number;
  max?: number;
}

/** Inputs the action fills itself; never shown as options. */
const FILLED_BY_US = new Set(["prompt", "image_url", "image_urls", "mask_url", "sync_mode", "num_images", "aspect_ratio"]);

type JsonSchema = {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  properties?: Record<string, JsonSchema>;
  allOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  $ref?: string;
};

/**
 * fal publishes an OpenAPI document per endpoint at
 * https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<id>. This reads
 * the input schema of its submit call into form fields, and says whether the
 * endpoint takes one picture or a list.
 */
export function falSchemaToParams(openapi: unknown, endpointId: string): { params: ParamSpec[]; imageField?: FalImageField } {
  const doc = openapi as { paths?: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: JsonSchema }> } } }>; components?: { schemas?: Record<string, JsonSchema> } };
  const resolve = (s: JsonSchema | undefined): JsonSchema | undefined => {
    if (!s) return undefined;
    if (s.$ref) return resolve(doc.components?.schemas?.[s.$ref.split("/").at(-1)!]);
    if (s.allOf?.length === 1) return resolve(s.allOf[0]);
    return s;
  };
  const path = doc.paths?.[`/${endpointId}`] ?? Object.values(doc.paths ?? {})[0];
  const input = resolve(path?.post?.requestBody?.content?.["application/json"]?.schema);
  const props = input?.properties ?? {};
  const imageField: FalImageField | undefined = "image_urls" in props ? "image_urls" : "image_url" in props ? "image_url" : undefined;
  const params: ParamSpec[] = [];
  for (const [key, raw] of Object.entries(props)) {
    if (FILLED_BY_US.has(key)) continue;
    const s = resolve(raw.anyOf?.find((a) => a.type !== "null") ?? raw) ?? raw;
    const title = raw.title ?? s.title ?? key.replace(/_/g, " ");
    const base = { key, title, ...(raw.description ? { description: raw.description } : {}) };
    const def = raw.default ?? s.default;
    if (s.enum?.length) {
      params.push({ ...base, type: "enum", choices: s.enum.filter((v): v is string | number => typeof v === "string" || typeof v === "number"), ...(typeof def === "string" || typeof def === "number" ? { default: def } : {}) });
    } else if (s.type === "boolean" || s.type === "number" || s.type === "integer" || s.type === "string") {
      params.push({
        ...base,
        type: s.type,
        ...(typeof def === "string" || typeof def === "number" || typeof def === "boolean" ? { default: def } : {}),
        ...(s.minimum !== undefined ? { min: s.minimum } : {}),
        ...(s.maximum !== undefined ? { max: s.maximum } : {}),
      });
    }
  }
  return { params, ...(imageField ? { imageField } : {}) };
}

export const falSchemaUrl = (endpointId: string) => `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${encodeURIComponent(endpointId)}`;

const PROVIDER_NAMES: Record<Exclude<EditProviderId, "extra">, string> = { gemini: "Google Gemini", fal: "fal", openrouter: "OpenRouter", openai: "OpenAI" };

/**
 * Whether a tool can run with what the user has set up. Each tool needs a
 * kind of model (an editor that takes several pictures, a background
 * remover, an upscaler); a tool shows up only when a configured provider
 * offers one, and otherwise says which provider would turn it on.
 */
export function actionAvailability(actionId: string, keyed: readonly EditProviderId[], prefer?: EditProviderId, extra?: ExtraEditModels): { ok: true; model: EditModel } | { ok: false; hint: string } {
  const model = pickModel(actionId, keyed, prefer, extra);
  if (model) return { ok: true, model };
  // The extras' connection is not something a key turns on: the hint names keys only.
  const could = Object.keys(ACTION_DEFAULTS[actionId] ?? {}) as Exclude<EditProviderId, "extra">[];
  if (!could.length) return { ok: false, hint: "No model for this yet." };
  return { ok: false, hint: `Needs a ${could.map((p) => PROVIDER_NAMES[p]).join(" or ")} key in the Control Center, AI.` };
}
