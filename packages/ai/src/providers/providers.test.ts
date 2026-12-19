import { EnrichmentError, KEY_WAIT_MS } from "@gonnakeepthis/core";
import { describe, expect, it } from "vitest";
import { INTENT_VOCABULARY, PROMPT_VERSION, SYSTEM_PROMPT } from "../prompt";
import { OUTPUT } from "../test-helpers";
import { AnthropicProvider } from "./anthropic";
import { OpenAiCompatibleProvider } from "./openai-compatible";

const input = {
  frames: [{ mimeType: "image/png" as const, data: "AAAA" }],
  media: { mimeType: "image/png", animated: false },
  source: { site: "reddit" },
  intentVocabulary: INTENT_VOCABULARY,
  context: { postTitle: "t", replies: [] },
};

type Call = { url: string; init: RequestInit; body: Record<string, any> };

function fakeFetch(respond: (call: Call) => Response) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body ?? "{}")) };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { fn, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const anthropicMessage = (text: string, stop_reason = "end_turn") => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-sonnet-5-5",
  content: [{ type: "text", text }],
  stop_reason,
  stop_sequence: null,
  usage: { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 300, cache_creation_input_tokens: 0 },
});

describe("AnthropicProvider", () => {
  it("sends the image, cached system prompt and JSON schema, and parses the reply", async () => {
    const { fn, calls } = fakeFetch(() => json(anthropicMessage(JSON.stringify(OUTPUT))));
    const provider = new AnthropicProvider({ apiKey: "sk-test", fetch: fn, maxRetries: 0 });
    const { result, usage } = await provider.enrich(input);

    expect(provider.model).toBe("claude-sonnet-5-5");
    expect(provider.promptVersion).toBe(PROMPT_VERSION);
    expect(result.intents).toEqual(["sarcasm", "unimpressed"]);
    expect(usage).toEqual({ inputTokens: 1200, outputTokens: 120 });

    const [call] = calls;
    expect(call?.url).toBe("https://api.anthropic.com/v1/messages");
    const headers = new Headers(call?.init.headers);
    expect(headers.get("x-api-key") ?? headers.get("authorization")).toMatch(/sk-test/);
    expect(headers.get("anthropic-dangerous-direct-browser-access")).toBe("true");
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(call?.body.model).toBe("claude-sonnet-5-5");
    expect(call?.body.fallbacks).toBe("default");
    expect(call?.body.system[0]).toMatchObject({ text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } });
    expect(call?.body.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    expect(call?.body.messages[0].content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAAA" },
    });
    expect(call?.body).not.toHaveProperty("temperature");
  });

  it("does not ask Haiku for fallbacks", async () => {
    const { fn, calls } = fakeFetch(() => json(anthropicMessage(JSON.stringify(OUTPUT))));
    await new AnthropicProvider({ apiKey: "k", model: "claude-haiku-5-5", fetch: fn, maxRetries: 0 }).enrich(input);
    expect(calls[0]?.body).not.toHaveProperty("fallbacks");
  });

  it("maps a bad key or no credit to a wait on the whole connection, and a rate limit to a retry", async () => {
    const auth = fakeFetch(() => json({ type: "error", error: { type: "authentication_error", message: "bad" } }, 401));
    const err1 = await new AnthropicProvider({ apiKey: "k", fetch: auth.fn, maxRetries: 0 }).enrich(input).catch((e) => e);
    expect(err1).toBeInstanceOf(EnrichmentError);
    expect(err1).toMatchObject({ connectionWide: true, retryable: true, retryAfterMs: KEY_WAIT_MS });
    const broke = fakeFetch(() => json({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, 400));
    const err3 = await new AnthropicProvider({ apiKey: "k", fetch: broke.fn, maxRetries: 0 }).enrich(input).catch((e) => e);
    expect(err3).toMatchObject({ connectionWide: true, retryable: true });

    const limited = fakeFetch(() =>
      json({ type: "error", error: { type: "rate_limit_error", message: "slow" } }, 429, { "retry-after": "20" }),
    );
    const err2 = await new AnthropicProvider({ apiKey: "k", fetch: limited.fn, maxRetries: 0 }).enrich(input).catch((e) => e);
    expect(err2.retryable).toBe(true);
    expect(err2.retryAfterMs).toBe(20_000);
  });

  it("tries once more after an overload, and calls a bad request permanent", async () => {
    let n = 0;
    const flaky = fakeFetch(() => (n++ === 0 ? json({ type: "error", error: { type: "overloaded_error", message: "busy" } }, 529) : json(anthropicMessage(JSON.stringify(OUTPUT)))));
    const { result } = await new AnthropicProvider({ apiKey: "k", fetch: flaky.fn }).enrich(input);
    expect(result.intents).toEqual(["sarcasm", "unimpressed"]);
    expect(flaky.calls).toHaveLength(2);

    const bad = fakeFetch(() => json({ type: "error", error: { type: "invalid_request_error", message: "no such model" } }, 400));
    const err = await new AnthropicProvider({ apiKey: "k", fetch: bad.fn }).enrich(input).catch((e) => e);
    expect(err.retryable).toBe(false);
    expect(err.message).toContain("no such model");
    expect(bad.calls).toHaveLength(1);

    const down = fakeFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    const gone = await new AnthropicProvider({ apiKey: "k", fetch: down.fn, maxRetries: 0 }).enrich(input).catch((e) => e);
    expect(gone.retryable).toBe(true);
  });

  it("treats a refusal as permanent", async () => {
    const { fn } = fakeFetch(() => json(anthropicMessage("", "refusal")));
    const err = await new AnthropicProvider({ apiKey: "k", fetch: fn, maxRetries: 0 }).enrich(input).catch((e) => e);
    expect(err.retryable).toBe(false);
  });
});

describe("OpenAiCompatibleProvider", () => {
  const reply = (content: string) => json({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

  it("posts chat completions with a data URL image and a strict schema", async () => {
    const { fn, calls } = fakeFetch(() => reply(JSON.stringify(OUTPUT)));
    const provider = new OpenAiCompatibleProvider({
      id: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1/",
      apiKey: "or-key",
      model: "some/model",
      fetch: fn,
    });
    const { result, usage } = await provider.enrich(input);
    expect(result.meme?.name).toBe("Hide the Pain Harold");
    expect(usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    const [call] = calls;
    expect(call?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(new Headers(call?.init.headers).get("authorization")).toBe("Bearer or-key");
    expect(call?.body.response_format.json_schema.strict).toBe(true);
    expect(call?.body.messages[1].content[0].image_url.url).toBe("data:image/png;base64,AAAA");
  });

  it("falls back to prompt-only JSON and tolerates prose around it", async () => {
    const { fn, calls } = fakeFetch(() => reply(`Here you go: ${JSON.stringify(OUTPUT)}`));
    const provider = new OpenAiCompatibleProvider({ baseUrl: "http://localhost:11434/v1", model: "m", jsonMode: "none", fetch: fn });
    await provider.enrich(input);
    expect(calls[0]?.body).not.toHaveProperty("response_format");
    expect(calls[0]?.body.messages[1].content.at(-1).text).toContain("Reply with only a JSON object");
  });

  it("classifies HTTP errors", async () => {
    const server = fakeFetch(() => new Response("boom", { status: 503 }));
    const err = await new OpenAiCompatibleProvider({ baseUrl: "http://x", model: "m", fetch: server.fn }).enrich(input).catch((e) => e);
    expect(err.retryable).toBe(true);
    const bad = fakeFetch(() => new Response("no", { status: 401 }));
    const err2 = await new OpenAiCompatibleProvider({ baseUrl: "http://x", model: "m", fetch: bad.fn }).enrich(input).catch((e) => e);
    expect(err2).toMatchObject({ retryable: true, connectionWide: true, message: "the API key was rejected" });
    const broke = fakeFetch(() => new Response("Insufficient credits", { status: 402 }));
    const err3 = await new OpenAiCompatibleProvider({ baseUrl: "http://x", model: "m", fetch: broke.fn }).enrich(input).catch((e) => e);
    expect(err3).toMatchObject({ retryable: true, connectionWide: true });
    const flagged = fakeFetch(() => new Response("Input was flagged by moderation", { status: 403 }));
    const err5 = await new OpenAiCompatibleProvider({ baseUrl: "http://x", model: "m", fetch: flagged.fn }).enrich(input).catch((e) => e);
    expect(err5).toMatchObject({ retryable: false, connectionWide: false });
    const wrong = fakeFetch(() => new Response("no such model", { status: 404 }));
    const err4 = await new OpenAiCompatibleProvider({ baseUrl: "http://x", model: "m", fetch: wrong.fn }).enrich(input).catch((e) => e);
    expect(err4.retryable).toBe(false);
  });
});
