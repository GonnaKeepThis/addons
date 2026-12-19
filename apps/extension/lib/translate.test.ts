import { type AiSettings, parseAiSettings } from "@gonnakeepthis/ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Capture } from "@gonnakeepthis/core";
import type { ExtraAiHere } from "./extras/types";
import type { PictureAi } from "./picture-ai";
import { setPlatform } from "./platform";
import { memoryPlatform } from "./platform/memory";
import { LEDGER_KEY } from "./ai-core/ledger";
import { translateCaption, translateWay, type TranslateWay } from "./translate";

const HREF = "ext://options.html#connect-ai";
const g = globalThis as { Translator?: unknown; LanguageDetector?: unknown };

/** The way as it was decided by hand before lib/ai-core, kept to check the one decision against. */
function before(ai: PictureAi | undefined): TranslateWay {
  const model = ai?.settings.keys.gemini.trim() ? ({ to: "Gemini", via: "gemini" } as const) : ai?.words ? ({ to: ai.words.to, via: "tagging" } as const) : undefined;
  if (g.Translator) return model ? { kind: "browser", fallback: model.to, via: model.via } : { kind: "browser" };
  if (model) return { kind: "model", ...model };
  return { kind: "none", hint: "Connect AI in the Control Center to translate captions here.", href: HREF };
}

const settings = (raw: object, gemini = ""): AiSettings => {
  const s = parseAiSettings(raw);
  return { ...s, keys: { ...s.keys, gemini } };
};
const ai = (s: AiSettings, words?: string): PictureAi => ({
  settings: s,
  keyed: s.keys.gemini ? ["gemini"] : [],
  ...(words ? { words: { to: words, origins: [], ask: async () => '"SALUT"'  } } : {}),
});

const CASES: Array<[string, PictureAi | undefined]> = [
  ["nothing loaded", undefined],
  ["nothing connected", ai(settings({}))],
  ["a Gemini key", ai(settings({}, "AQ.x"))],
  ["Claude tags", ai(settings({ provider: "anthropic", keys: { anthropic: "sk-ant-x" } }), "Claude Sonnet 5.5")],
  ["Claude tags, and a Gemini key", ai(settings({ provider: "anthropic", keys: { anthropic: "sk-ant-x" } }, "AQ.x"), "Claude Sonnet 5.5")],
  ["Gemini tags", ai(settings({ provider: "gemini" }, "AQ.x"), "Gemini Flash")],
  ["a server on this computer tags", ai(settings({ provider: "openai-compatible", openaiCompatible: { preset: "ollama", baseUrl: "http://localhost:11434/v1", model: "llava" } }), "Ollama · llava")],
  ["the browser's built-in model tags (it answers no text)", ai(settings({ provider: "chrome-builtin" }))],
];

beforeEach(() => {
  vi.stubGlobal("browser", { runtime: { getURL: (p: string) => `ext:/${p}` } });
});
afterEach(() => {
  setPlatform(undefined);
  vi.unstubAllGlobals();
  delete g.Translator;
  delete g.LanguageDetector;
});

describe("how a caption gets translated here", () => {
  for (const translator of [false, true])
    for (const [name, a] of CASES)
      it(`${name}, ${translator ? "the browser translates" : "no translator in the browser"}: as before the one decision`, () => {
        if (translator) g.Translator = {};
        expect(translateWay(a)).toEqual(before(a));
      });
});

describe("translating through the one door", () => {
  const p = memoryPlatform();
  beforeEach(() => setPlatform(p));
  const translatorWith = (availability: string) => ({
    availability: async () => availability,
    create: async () => ({ translate: async (t: string) => ` ${t} (ro) ` }),
  });
  const ro = { code: "ro", name: "Romanian" };

  it("the browser does it where it can, and the ledger counts it", async () => {
    g.Translator = translatorWith("available");
    const a = ai(settings({}));
    expect(await translateCaption("hello", ro, translateWay(a), a)).toBe("hello (ro)");
    await vi.waitFor(async () => expect(JSON.stringify((await p.storage.get([LEDGER_KEY]))[LEDGER_KEY])).toContain('"browser":{"n":1'));
  });

  it("a language the browser cannot do goes to the connection behind it", async () => {
    g.Translator = translatorWith("unavailable");
    const a = ai(settings({ provider: "anthropic", keys: { anthropic: "sk-ant-x" } }), "Claude Sonnet 5.5");
    expect(await translateCaption("hello", ro, translateWay(a), a)).toBe("SALUT");
  });

  it("with nothing behind it, a language worth downloading is downloaded, and one it cannot do is said plainly", async () => {
    const a = ai(settings({}));
    g.Translator = translatorWith("downloadable");
    expect(await translateCaption("hello", ro, translateWay(a), a)).toBe("hello (ro)");
    g.Translator = translatorWith("unavailable");
    await expect(translateCaption("hello", ro, translateWay(a), a)).rejects.toThrow("your browser cannot translate from en to Romanian");
  });

  it("Gemini's key answers where the browser has no translator", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '"SALUT"' }] } }] }));
    });
    const a = ai(settings({}, "AQ.x"));
    expect(await translateCaption("hello", ro, translateWay(a), a)).toBe("SALUT");
    expect(seen[0]).toContain("generativelanguage.googleapis.com");
  });

  it("the extras' connection never translates on a keep marked not for AI; the browser still does", async () => {
    delete g.Translator;
    const ask = vi.fn(async () => '"SALUT"');
    const extra = { runs: true, offered: true, stopped: false, asks: false, gone: false, fact: "", origins: [], tagger: () => undefined, ask } satisfies ExtraAiHere;
    const a: PictureAi = { ...ai(settings({})), keyed: ["extra"], extra };
    const marked = { user: { tags: [], favourite: false, notForAi: true } } as unknown as Capture;
    const plain = { user: { tags: [], favourite: false } } as unknown as Capture;
    await expect(translateCaption("hello", ro, translateWay(a), a, marked)).rejects.toThrow("You marked it not for AI.");
    expect(ask).not.toHaveBeenCalled();
    expect(await translateCaption("hello", ro, translateWay(a), a, plain)).toBe("SALUT");
    expect(ask).toHaveBeenCalledTimes(1);
    g.Translator = translatorWith("available");
    expect(await translateCaption("hello", ro, translateWay(a), a, marked)).toBe("hello (ro)");
    delete g.Translator;
  });

  it("nothing set up is said as before", async () => {
    await expect(translateCaption("hello", ro, translateWay(undefined), undefined)).rejects.toThrow("no translator is set up");
  });
});
