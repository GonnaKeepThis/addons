import { createProvider, INTENT_VOCABULARY, parseAiSettings, textAsker } from "@gonnakeepthis/ai";
import { describe, expect, it } from "vitest";
import { acceptOffer, aiCards, aiFeatures, cardDoes, cardSends, taggingCardOf, taggingOffer, taggingReadiness } from "./ai-features";

const here = { consent: true };

describe("taggingReadiness", () => {
  it("a provider synced from another device without its key is not ready, and says which key", () => {
    const synced = parseAiSettings({ provider: "anthropic", anthropic: { apiKey: "", model: "claude-sonnet-4-5" } });
    const t = taggingReadiness(synced, here);
    expect(t).toMatchObject({ state: "needs-key", keyId: "secret.ai.anthropic", keyName: "Anthropic key" });
    const tagging = aiFeatures(t, [], undefined, false).find((f) => f.id === "tagging")!;
    expect(tagging.on).toBe(false);
    expect(tagging.by).toMatch(/isn't on this device/);
  });

  it("with its key it is ready; off is off; no access here is not ready", () => {
    const withKey = parseAiSettings({ provider: "anthropic", anthropic: { apiKey: "sk-ant-xxxxxxxxxxxxxxxx", model: "claude-sonnet-4-5" } });
    expect(taggingReadiness(withKey, here).state).toBe("ready");
    expect(taggingReadiness(withKey, { consent: false }).state).toBe("needs-setup");
    expect(taggingReadiness(parseAiSettings({}), here).state).toBe("off");
    const openrouter = parseAiSettings({ provider: "openai-compatible", openaiCompatible: { preset: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: "", model: "x", jsonMode: "object" } });
    expect(taggingReadiness(openrouter, here)).toMatchObject({ state: "needs-key", keyId: "secret.ai.openai" });
    expect(taggingReadiness(parseAiSettings({ provider: "chrome-builtin" }), { consent: true, builtin: false }).state).toBe("needs-setup");
  });
});

describe("the one Gemini key, for tagging", () => {
  const key = "AQ.test-key-1234";

  it("is offered only where tagging is not set up, and never taken silently", () => {
    const off = parseAiSettings({ keys: { gemini: key } });
    expect(taggingReadiness(off, here).state).toBe("off");
    const offer = taggingOffer(off);
    expect(offer).toMatchObject({ provider: "gemini", keyName: "Gemini key", last4: "1234", origins: ["https://generativelanguage.googleapis.com/*"] });
    expect(offer!.perItem).toBeGreaterThan(0);
    expect(taggingOffer(parseAiSettings({}))).toBeUndefined();
    // Something else is chosen (even one stuck without its key): no offer to switch it behind the user's back.
    const anthropic = parseAiSettings({ provider: "anthropic", keys: { gemini: key } });
    expect(taggingOffer(anthropic)).toBeUndefined();
    const picked = acceptOffer(off, offer!);
    expect(picked).toMatchObject({ provider: "gemini", autoEnrich: true });
  });

  it("uses the one Gemini key, and says which key is missing where it isn't", () => {
    const gemini = parseAiSettings({ provider: "gemini", keys: { gemini: key } });
    expect(taggingReadiness(gemini, here)).toMatchObject({ state: "ready", label: "Gemini Flash" });
    expect(taggingReadiness(parseAiSettings({ provider: "gemini" }), here)).toMatchObject({ state: "needs-key", keyId: "secret.ai.gemini", keyName: "Gemini key" });
    expect(taggingReadiness(gemini, { consent: false })).toMatchObject({ state: "needs-setup", allow: ["https://generativelanguage.googleapis.com/*"] });
    const p = createProvider(gemini);
    expect(p).toMatchObject({ id: "gemini", model: "gemini-flash-latest" });
  });

  it("tags through Gemini's OpenAI-compatible endpoint with the borrowed key", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const answer = { meme_name: null, description: "d", ocr_text: "", intents: ["agree"], tags: ["t"], tone: [], subjects: [], search_terms: [] };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }) as unknown as typeof fetch;
    const p = createProvider(parseAiSettings({ provider: "gemini", keys: { gemini: key } }), fake)!;
    await p
      .enrich({ frames: [], media: { mimeType: "image/png", animated: false }, source: { site: "reddit", community: "x" }, context: { postTitle: "t", replies: [], score: 1 }, intentVocabulary: INTENT_VOCABULARY } as never)
      .catch(() => undefined);
    expect(calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${key}`);
    expect(JSON.parse(calls[0]!.init.body as string).response_format).toEqual({ type: "json_object" });
  });

  it("with picture AI on and tagging off, the tagging line points at the key already here", () => {
    const tagging = aiFeatures({ state: "off" }, ["gemini"], undefined, false).find((f) => f.id === "tagging")!;
    expect(tagging.by).toMatch(/Gemini key can do it too/);
  });
});

describe("a tagging key also translates captions", () => {
  it("answers in words with the tagging model; nothing for the built-in model", async () => {
    const seen: string[] = [];
    const fake = (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ content: [{ type: "text", text: "SALUT" }] }));
    }) as unknown as typeof fetch;
    const ask = textAsker(parseAiSettings({ provider: "anthropic", anthropic: { apiKey: "sk-ant-x", model: "claude-sonnet-5-5" } }), fake)!;
    expect(await ask("translate HELLO")).toBe("SALUT");
    expect(seen).toEqual(["https://api.anthropic.com/v1/messages"]);
    expect(textAsker(parseAiSettings({ provider: "chrome-builtin" }))).toBeUndefined();
    expect(textAsker(parseAiSettings({ provider: "gemini" }))).toBeUndefined();
    const tr = aiFeatures({ state: "ready", label: "Claude Sonnet 5.5" }, [], undefined, false).find((f) => f.id === "translate")!;
    expect(tr).toMatchObject({ on: true, by: "Claude Sonnet 5.5" });
  });
});

describe("one card per AI connection", () => {
  // Picture keys as they were stored before one store: the cards read them the same.
  const edit = (gemini = "", fal = "") => ({ gemini: { apiKey: gemini }, fal: { apiKey: fal } });
  const cardsFor = (s0: ReturnType<typeof parseAiSettings>, e: ReturnType<typeof edit>) => {
    const s = { ...s0, keys: { ...s0.keys, gemini: e.gemini.apiKey, fal: e.fal.apiKey } };
    const keyed = [...(e.gemini.apiKey ? ["gemini" as const] : []), ...(e.fal.apiKey ? ["fal" as const] : [])];
    const t = taggingReadiness(s, { consent: true });
    return aiCards(s, aiFeatures(t, keyed, undefined, false, taggingCardOf(s)));
  };

  it("the tagging key gets a card like the picture key, first, with its model and what goes where", () => {
    const s = parseAiSettings({
      provider: "anthropic",
      autoEnrich: true,
      anthropic: {
        apiKey: "sk-ant-api03-abcdefghijklmnop",
        model: "claude-sonnet-5-5",
      },
    });
    const cards = cardsFor(s, edit("AQ.Ab8RN6-test-6OSA"));
    expect(cards.map((c) => c.id)).toEqual(["anthropic", "gemini"]);
    const [claude, gemini] = cards;
    expect(claude).toMatchObject({
      name: "Anthropic",
      model: "Claude Sonnet 5.5",
      keyId: "secret.ai.anthropic",
      does: ["tagging"],
    });
    expect(claude!.fact).toBe("key sk-a…mnop");
    expect(cardDoes(claude!)).toBe("Tagging what you keep.");
    expect(cardSends(claude!, true)).toMatch(/each picture you keep/);
    expect(gemini).toMatchObject({
      name: "Google Gemini",
      keyId: "secret.ai.gemini",
      does: ["edit", "translate"],
    });
    expect(cardDoes(gemini!)).toBe(
      "Picture tools in Make and translating captions.",
    );
    expect(gemini!.model).toBeUndefined();
  });

  it("one key doing every job is one card; an OpenRouter key shows as OpenRouter", () => {
    const g = parseAiSettings({ provider: "gemini", autoEnrich: false });
    const [only, ...rest] = cardsFor(g, edit("AQ.Ab8RN6-test-6OSA"));
    expect(rest).toEqual([]);
    expect(only!.does).toEqual(["tagging", "edit", "translate"]);
    expect(cardSends(only!, false)).toMatch(/when you ask for tags/);
    const or = parseAiSettings({
      provider: "openai-compatible",
      openaiCompatible: {
        preset: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-v1-0123456789abcdef",
        model: "anthropic/claude-sonnet-5.5",
        jsonMode: "object",
      },
    });
    expect(cardsFor(or, edit())[0]).toMatchObject({
      id: "openrouter",
      name: "OpenRouter",
      keyId: "secret.ai.openai",
      does: ["tagging", "translate"],
    });
  });

  it("a key that does nothing now still shows, last; a local server and this computer have no key", () => {
    const s = parseAiSettings({
      provider: "off",
      anthropic: {
        apiKey: "sk-ant-api03-abcdefghijklmnop",
        model: "claude-sonnet-5-5",
      },
    });
    const cards = cardsFor(s, edit("", "fal-key-0123456789"));
    expect(cards.map((c) => [c.id, c.does.length])).toEqual([
      ["fal", 2],
      ["anthropic", 0],
    ]);
    expect(cardDoes(cards[1]!)).toBe("");
    const local = parseAiSettings({
      provider: "openai-compatible",
      openaiCompatible: {
        preset: "ollama",
        baseUrl: "http://localhost:11434/v1",
        apiKey: "",
        model: "gemma3",
        jsonMode: "none",
      },
    });
    expect(cardsFor(local, edit())[0]).toMatchObject({
      id: "local",
      fact: "localhost:11434",
    });
    expect(cardsFor(local, edit())[0]!.keyId).toBeUndefined();
    expect(
      cardsFor(parseAiSettings({ provider: "chrome-builtin" }), edit())[0],
    ).toMatchObject({ id: "device", does: ["tagging"] });
  });
});
