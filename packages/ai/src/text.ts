import { type AiSettings, GEMINI_OPENAI_BASE } from "./settings";

/**
 * One short text answer from the tagging model, for small jobs that a key the
 * user already has can do (translating a caption). Undefined when the
 * settings name nothing that can answer here: off, Chrome's built-in model,
 * or a missing key. The extras' connection asks in its own way.
 */
export function textAsker(settings: AiSettings, fetchFn: typeof fetch = (...a) => fetch(...a)): ((prompt: string) => Promise<string>) | undefined {
  if (settings.provider === "anthropic") {
    const key = settings.keys.anthropic.trim();
    if (!key) return undefined;
    return async (prompt) => {
      const res = await fetchFn("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          // The user's own key, sent from their browser straight to the API.
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({ model: settings.anthropic.model, max_tokens: 400, messages: [{ role: "user", content: prompt }] }),
      });
      if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "the API key was rejected" : `Anthropic answered ${res.status}`);
      const json = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
      return (json.content ?? []).map((b) => (b.type === "text" ? (b.text ?? "") : "")).join("").trim();
    };
  }
  const chat =
    settings.provider === "openai-compatible"
      ? { base: settings.openaiCompatible.baseUrl.trim(), key: settings.keys.openai.trim(), model: settings.openaiCompatible.model.trim() }
      : settings.provider === "gemini"
        ? { base: GEMINI_OPENAI_BASE, key: settings.keys.gemini.trim(), model: settings.gemini.model.trim() }
        : undefined;
  if (!chat || !chat.base || !chat.model) return undefined;
  if (settings.provider === "gemini" && !chat.key) return undefined;
  return async (prompt) => {
    const res = await fetchFn(`${chat.base.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(chat.key ? { authorization: `Bearer ${chat.key}` } : {}), "x-title": "GonnaKeepThis" },
      body: JSON.stringify({ model: chat.model, max_tokens: 400, messages: [{ role: "user", content: prompt }] }),
    });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "the API key was rejected" : `the model answered ${res.status}`);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
    return (json.choices?.[0]?.message?.content ?? "").trim();
  };
}
