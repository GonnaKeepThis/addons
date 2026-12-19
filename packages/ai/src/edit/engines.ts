import { bytesToBase64 } from "../base64";
import {
  type EditEngine,
  type EditEngineOptions,
  EditError,
  type EditImage,
  type EditOutput,
  type EditProviderId,
  type EditRequest,
  errorForStatus,
} from "./types";

/** A picture as a data address, as most image APIs take one. */
export const dataUrl = (img: EditImage) => `data:${img.mimeType};base64,${bytesToBase64(img.bytes)}`;

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A data: URL or a plain https URL the provider hosts its result at. */
export async function fetchImage(url: string, doFetch: typeof fetch, signal?: AbortSignal): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
  if (m) {
    const bytes = m[2] ? base64ToBytes(m[3]!) : new TextEncoder().encode(decodeURIComponent(m[3]!));
    return { bytes, mimeType: m[1]! };
  }
  const res = await doFetch(url, signal ? { signal } : {});
  if (!res.ok) throw new EditError("network", `Could not download the result (${res.status}).`, res.status);
  return { bytes: new Uint8Array(await res.arrayBuffer()), mimeType: res.headers.get("content-type")?.split(";")[0] || "image/png" };
}

async function post(doFetch: typeof fetch, url: string, headers: Record<string, string>, body: unknown, where: string, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await doFetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new EditError("network", `Could not reach ${where}: ${(e as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) throw errorForStatus(res.status, text, where);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EditError("other", `${where} sent something that is not JSON.`);
  }
}

// ---------------------------------------------------------------- Gemini

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  inline_data?: { mime_type: string; data: string };
  thought?: boolean;
}
interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
}

/** Gemini API direct, with an AI Studio key. Pictures in and out as inline base64. */
export const geminiEngine: EditEngine = {
  provider: "gemini",
  async edit(req: EditRequest, o: EditEngineOptions): Promise<EditOutput> {
    const doFetch = o.fetch ?? fetch;
    const imageConfig: Record<string, unknown> = {};
    if (req.aspectRatio) imageConfig.aspectRatio = req.aspectRatio;
    for (const [k, v] of Object.entries(req.params ?? {})) if (k === "imageSize") imageConfig.imageSize = v;
    const body = {
      contents: [
        {
          role: "user",
          // Labels go right before their picture, so "picture 2" means something.
          parts: [
            ...req.images.flatMap((img) => [
              ...(img.label ? [{ text: `${img.label}:` }] : []),
              { inline_data: { mime_type: img.mimeType, data: bytesToBase64(img.bytes) } },
            ]),
            { text: req.prompt },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"],
        ...(Object.keys(imageConfig).length ? { imageConfig } : {}),
      },
    };
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(o.model)}:generateContent`;
    const json = (await post(doFetch, url, { "x-goog-api-key": o.apiKey }, body, "Gemini", o.signal)) as GeminiResponse;
    if (json.promptFeedback?.blockReason) throw new EditError("refused", `Gemini refused this edit (${json.promptFeedback.blockReason}).`);
    const parts = (json.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought);
    const images = parts.flatMap((p) => {
      const d = p.inlineData ?? (p.inline_data ? { mimeType: p.inline_data.mime_type, data: p.inline_data.data } : undefined);
      return d ? [{ bytes: base64ToBytes(d.data), mimeType: d.mimeType }] : [];
    });
    const text = parts.map((p) => p.text ?? "").join(" ").trim() || undefined;
    if (!images.length) {
      const reason = json.candidates?.[0]?.finishReason;
      throw new EditError(reason && /SAFETY|PROHIBITED|IMAGE_OTHER|RECITATION/.test(reason) ? "refused" : "no-image", text ?? `Gemini sent no picture${reason ? ` (${reason})` : ""}.`);
    }
    return { images, ...(text ? { text } : {}) };
  },
};

// ---------------------------------------------------------------- OpenRouter

interface OpenRouterResponse {
  choices?: Array<{ message?: { content?: string | null; images?: Array<{ image_url?: { url?: string } }> }; finish_reason?: string }>;
  usage?: { cost?: number };
  error?: { message?: string; code?: number };
}

/** OpenRouter chat completions with image output. Uses the key from OpenRouter sign-in. */
export const openRouterEngine: EditEngine = {
  provider: "openrouter",
  async edit(req: EditRequest, o: EditEngineOptions): Promise<EditOutput> {
    const doFetch = o.fetch ?? fetch;
    const { imageOnly, ...params } = req.params ?? {};
    const body = {
      model: o.model,
      // Image-only models (FLUX and the like) reject a text modality.
      modalities: imageOnly ? ["image"] : ["image", "text"],
      messages: [
        {
          role: "user",
          content: [
            ...req.images.flatMap((img) => [...(img.label ? [{ type: "text", text: `${img.label}:` }] : []), { type: "image_url", image_url: { url: dataUrl(img) } }]),
            { type: "text", text: req.prompt },
          ],
        },
      ],
      ...(req.aspectRatio ? { image_config: { aspect_ratio: req.aspectRatio } } : {}),
      usage: { include: true },
      ...params,
    };
    const json = (await post(doFetch, "https://openrouter.ai/api/v1/chat/completions", { authorization: `Bearer ${o.apiKey}`, "x-title": "GonnaKeepThis" }, body, "OpenRouter", o.signal)) as OpenRouterResponse;
    if (json.error) throw new EditError("other", `OpenRouter: ${json.error.message ?? "error"}`);
    const msg = json.choices?.[0]?.message;
    const urls = (msg?.images ?? []).map((i) => i.image_url?.url).filter((u): u is string => !!u);
    const text = msg?.content?.trim() || undefined;
    if (!urls.length) throw new EditError(json.choices?.[0]?.finish_reason === "content_filter" ? "refused" : "no-image", text ?? "The model sent no picture.");
    const images = await Promise.all(urls.map((u) => fetchImage(u, doFetch, o.signal)));
    return { images, ...(text ? { text } : {}), ...(typeof json.usage?.cost === "number" ? { costUsd: json.usage.cost } : {}) };
  },
};

// ---------------------------------------------------------------- fal

interface FalQueued {
  request_id: string;
  status_url?: string;
  response_url?: string;
}
interface FalStatus {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
  queue_position?: number;
  error?: string;
}
interface FalResult {
  images?: Array<{ url: string; content_type?: string }>;
  image?: { url: string; content_type?: string };
  description?: string;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(new DOMException("aborted", "AbortError"))), { once: true });
  });

/**
 * How a fal endpoint names its picture inputs. Most edit endpoints take
 * `image_urls` (a list); single-input ones take `image_url`.
 */
export type FalImageField = "image_urls" | "image_url";

/**
 * fal's queue: submit, poll the status, fetch the result. Pictures go in as
 * data: URLs. `model` is the endpoint id, e.g. "fal-ai/flux-pro/kontext".
 */
export function falEngine(imageField: (model: string) => FalImageField = () => "image_urls", pollMs = 1000): EditEngine {
  return {
    provider: "fal",
    async edit(req: EditRequest, o: EditEngineOptions): Promise<EditOutput> {
      const doFetch = o.fetch ?? fetch;
      const auth = { authorization: `Key ${o.apiKey}` };
      const field = imageField(o.model);
      // fal takes a plain list, so the labels become a legend in the prompt.
      const legend = req.images.some((i) => i.label) ? `${req.images.map((i, n) => i.label ?? `Picture ${n + 1}`).join(", ")}, in this order. ` : "";
      const input: Record<string, unknown> = {
        ...(req.prompt ? { prompt: legend + req.prompt } : {}),
        ...(req.mask ? { mask_url: dataUrl(req.mask) } : {}),
        ...(field === "image_url" ? { image_url: dataUrl(req.images[0]!) } : { image_urls: req.images.map(dataUrl) }),
        ...(req.aspectRatio ? { aspect_ratio: req.aspectRatio } : {}),
        ...(req.count ? { num_images: req.count } : {}),
        ...(req.params ?? {}),
      };
      const queued = (await post(doFetch, `https://queue.fal.run/${o.model}`, auth, input, "fal", o.signal)) as FalQueued;
      if (!queued.request_id) throw new EditError("other", "fal did not queue the job.");
      // Status and result live under owner/app only; the endpoint's sub-path there answers 405.
      const app = `https://queue.fal.run/${o.model.split("/").slice(0, 2).join("/")}/requests/${queued.request_id}`;
      const statusUrl = queued.status_url ?? `${app}/status`;
      const responseUrl = queued.response_url ?? app;
      for (;;) {
        const res = await doFetch(statusUrl, { headers: auth, ...(o.signal ? { signal: o.signal } : {}) });
        if (!res.ok) throw errorForStatus(res.status, await res.text(), "fal");
        const s = (await res.json()) as FalStatus;
        if (s.status === "COMPLETED") {
          if (s.error) throw new EditError(/content|safety|nsfw/i.test(s.error) ? "refused" : "other", `fal: ${s.error}`);
          break;
        }
        o.onProgress?.(s.status === "IN_QUEUE" ? "queued" : "running", s.queue_position);
        await sleep(pollMs, o.signal);
      }
      const res = await doFetch(responseUrl, { headers: auth, ...(o.signal ? { signal: o.signal } : {}) });
      const text = await res.text();
      if (!res.ok) throw errorForStatus(res.status, text, "fal");
      const result = JSON.parse(text) as FalResult;
      const list = result.images ?? (result.image ? [result.image] : []);
      if (!list.length) throw new EditError("no-image", "fal sent no picture.");
      const images = await Promise.all(list.map((i) => fetchImage(i.url, doFetch, o.signal)));
      return { images, ...(result.description ? { text: result.description } : {}) };
    },
  };
}

/** The engine of a built-in provider. An engine the extras bring ("extra") is theirs to give. */
export function engineFor(provider: EditProviderId, imageField?: (model: string) => FalImageField): EditEngine {
  switch (provider) {
    case "extra":
      throw new EditError("other", "This build has no other AI for pictures.");
    case "gemini":
      return geminiEngine;
    case "openrouter":
      return openRouterEngine;
    case "fal":
      return falEngine(imageField);
    case "openai":
      throw new EditError("other", "OpenAI direct is not wired yet; use OpenRouter for its image models.");
  }
}
