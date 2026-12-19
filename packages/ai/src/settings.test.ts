import { describe, expect, it } from "vitest";
import { createProvider, legacyPictureRecord, openRouterKeyOf, parseAiSettings, toStoredAi } from "./settings";
import { keyedProviders, keyFor } from "./edit/settings";

describe("one store for every AI key", () => {
  it("reads the two records from before one store, keeping every key and the picture tools' first choice", () => {
    const s = parseAiSettings(
      { provider: "anthropic", anthropic: { apiKey: "sk-ant-1", model: "claude-sonnet-5-5" }, openaiCompatible: { preset: "openrouter", apiKey: "sk-or-1" } },
      { gemini: { apiKey: "AQ.1" }, fal: { apiKey: "fal-1" }, prefer: "fal" },
    );
    expect(s.keys).toEqual({ anthropic: "sk-ant-1", openai: "sk-or-1", gemini: "AQ.1", fal: "fal-1" });
    expect(s.pictures.prefer).toBe("fal");
    expect(s.anthropic).toEqual({ model: "claude-sonnet-5-5" });
    expect(keyedProviders(s)).toEqual(["gemini", "fal", "openrouter"]);
    expect(keyFor("openrouter", s)).toBe("sk-or-1");
    expect(openRouterKeyOf(s)).toBe("sk-or-1");
  });

  it("once a record has keys, the old places are never read again", () => {
    const s = parseAiSettings({ keys: { gemini: "" }, anthropic: { apiKey: "stale" } }, { gemini: { apiKey: "stale" } });
    expect(s.keys).toEqual({ anthropic: "", openai: "", gemini: "", fal: "" });
  });

  it("one unreadable field costs only that field, never the keys beside it", () => {
    const s = parseAiSettings({ provider: "something-new", autoEnrich: "yes", openaiCompatible: { preset: 7 }, keys: { anthropic: "sk-ant-1", gemini: 3 }, pictures: { prefer: "nobody" } });
    expect(s.provider).toBe("off");
    expect(s.keys.anthropic).toBe("sk-ant-1");
    expect(s.keys.gemini).toBe("");
    expect(s.pictures.prefer).toBeUndefined();
  });

  it("stores a copy where older builds read keys, and reads back the same", () => {
    const s = parseAiSettings({ provider: "gemini", keys: { anthropic: "a", openai: "o", gemini: "g", fal: "f" }, pictures: { prefer: "gemini" } });
    const stored = toStoredAi(s);
    expect(stored).toMatchObject({ anthropic: { apiKey: "a" }, openaiCompatible: { apiKey: "o" } });
    expect(legacyPictureRecord(s)).toEqual({ gemini: { apiKey: "g" }, fal: { apiKey: "f" }, prefer: "gemini" });
    expect(parseAiSettings(stored)).toEqual(s);
    // What an older build would read from the same two records.
    expect(parseAiSettings({ ...stored, keys: undefined, pictures: undefined }, legacyPictureRecord(s)).keys).toEqual(s.keys);
  });

  it("Gemini tagging uses the one Gemini key", () => {
    expect(createProvider(parseAiSettings({ provider: "gemini" }))).toBeUndefined();
    expect(createProvider(parseAiSettings({ provider: "gemini", keys: { gemini: "AQ.1" } }))).toMatchObject({ id: "gemini" });
  });
});

describe("a connection this build doesn't know", () => {
  it("an older record that names one ('hosted', 7 Dec 2026) reads as off, every key kept", () => {
    const s = parseAiSettings({ provider: "hosted", keys: { gemini: "AQ.x" }, pictures: { prefer: "hosted" } }, { prefer: "hosted" });
    expect(s.provider).toBe("off");
    expect(s.pictures.prefer).toBeUndefined();
    expect(s.keys.gemini).toBe("AQ.x");
    expect(parseAiSettings({ provider: "something-newer" }).provider).toBe("off");
  });

  it("the extras' connection lives in memory only: never stored, never in the copy older builds read", () => {
    const s = { ...parseAiSettings({ provider: "gemini", keys: { gemini: "AQ.x" } }), provider: "extra" as const, pictures: { prefer: "extra" as const } };
    expect(toStoredAi(s)).toMatchObject({ provider: "off", pictures: {} });
    expect(toStoredAi(s).pictures).not.toHaveProperty("prefer");
    expect(legacyPictureRecord(s)).not.toHaveProperty("prefer");
    expect(createProvider(s)).toBeUndefined();
  });
});
