import { type AiSettings, openRouterKeyOf } from "../settings";
import type { EditProviderId } from "./types";
import { explainGoogleError } from "./types";

/** Origins each provider needs, requested when its key is saved. fal hands results back from its media hosts. */
/** The extras' connection ("extra") says its own (apps/extension lib/extras). */
export const EDIT_ORIGINS: Record<Exclude<EditProviderId, "openai" | "extra">, string[]> = {
  gemini: ["https://generativelanguage.googleapis.com/*"],
  fal: ["https://queue.fal.run/*", "https://fal.media/*", "https://*.fal.media/*"],
  openrouter: ["https://openrouter.ai/*"],
};

/** Providers the picture tools can use with the keys in these settings (OpenRouter's sign-in counts). */
export function keyedProviders(s: AiSettings): EditProviderId[] {
  const out: EditProviderId[] = [];
  if (s.keys.gemini.trim()) out.push("gemini");
  if (s.keys.fal.trim()) out.push("fal");
  if (openRouterKeyOf(s)) out.push("openrouter");
  return out;
}

export function keyFor(provider: EditProviderId, s: AiSettings): string | undefined {
  const k = provider === "gemini" ? s.keys.gemini : provider === "fal" ? s.keys.fal : provider === "openrouter" ? openRouterKeyOf(s) : undefined;
  return k?.trim() || undefined;
}

/**
 * Checks a Gemini key for free: reads the model's description, which needs
 * a valid key but no billing. Picture calls still need billing turned on.
 */
export async function checkGeminiKey(apiKey: string, model: string, fetchFn: typeof fetch = fetch): Promise<{ ok: true } | { ok: false; reason: string }> {
  let res: Response;
  try {
    res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, { headers: { "x-goog-api-key": apiKey.trim() } });
  } catch (e) {
    return { ok: false, reason: `Could not reach Google: ${(e as Error).message}` };
  }
  if (res.ok) return { ok: true };
  if (res.status === 404) return { ok: false, reason: `The key works, but this account cannot use ${model}.` };
  const said = explainGoogleError(res.status, await res.text().catch(() => ""));
  if (said) return { ok: false, reason: said };
  if (res.status === 400 || res.status === 401 || res.status === 403) return { ok: false, reason: "Google did not accept this key. Copy it again from Google AI Studio." };
  return { ok: false, reason: `Google answered ${res.status}.` };
}
