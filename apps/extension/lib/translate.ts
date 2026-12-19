import { EDIT_ORIGINS, explainGoogleError } from "@gonnakeepthis/ai";
import type { Capture } from "@gonnakeepthis/core";
import { taggingCardOf } from "./ai-features";
import { extraAi, extraAiFailed, extraAiName } from "./extra-ai";
import { CannotTake, door, type Engines, HeldBack, NoWayError } from "./ai-core/door";
import { type Facts, factsFrom } from "./ai-core/facts";
import { note } from "./ai-core/ledger";
import { resolve, type Way } from "./ai-core/resolve";
import { requestAccess } from "./permissions";
import { platform } from "./platform";
import type { PictureAi } from "./picture-ai";

/** Languages offered first; the browser's own translator covers these pairs. */
export const LANGUAGES: ReadonlyArray<{ code: string; name: string }> = [
  { code: "en", name: "English" },
  { code: "ro", name: "Romanian" },
  { code: "de", name: "German" },
  { code: "fr", name: "French" },
  { code: "es", name: "Spanish" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "nl", name: "Dutch" },
  { code: "pl", name: "Polish" },
  { code: "uk", name: "Ukrainian" },
  { code: "tr", name: "Turkish" },
  { code: "ja", name: "Japanese" },
  { code: "zh", name: "Chinese" },
];

/** How a caption gets translated here: by the browser itself, by a connected model, or not yet. */
export type TranslateWay =
  | { kind: "browser"; fallback?: string; via?: Via }
  | { kind: "model"; to: string; via: Via }
  | { kind: "none"; hint: string; href: string };
/** Which key answers: the Gemini key (picture AI), the tagging model's key, or the extras' connection. */
type Via = "gemini" | "tagging" | "extra";

interface TranslatorApi {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(o: { sourceLanguage: string; targetLanguage: string }): Promise<{ translate(text: string): Promise<string> }>;
}
interface DetectorApi {
  create(): Promise<{ detect(text: string): Promise<Array<{ detectedLanguage: string; confidence: number }>> }>;
}
const g = globalThis as unknown as { Translator?: TranslatorApi; LanguageDetector?: DetectorApi };

/** What the editor knows, as the facts every AI job is decided from (lib/ai-core). */
function factsOf(ai: PictureAi | undefined): Facts {
  const tagger = ai?.words ? { id: taggingCardOf(ai.settings) ?? "other", label: ai.words.to, state: "ready" as const } : undefined;
  return factsFrom({ tagger, keyed: ai?.keyed ?? [], prefer: ai?.settings.pictures.prefer, translator: !!g.Translator });
}

const viaOf = (w: Extract<Way, { on: "yours" }>): Via => (w.engine === "gemini" ? "gemini" : w.engine === "extra" ? "extra" : "tagging");
const toOf = (w: Extract<Way, { on: "yours" }>, ai: PictureAi | undefined) => (w.engine === "extra" ? (extraAi()?.leavesTo ?? w.name) : w.engine === "gemini" ? w.name : (ai?.words?.to ?? w.name));

export function translateWay(ai: PictureAi | undefined): TranslateWay {
  // The browser first; a key the user already has does the job where the browser cannot: Gemini first (cheap and quick), else the model that tags.
  const { way, then } = resolve("translate", factsOf(ai));
  if (!way) return { kind: "none", hint: "Connect AI in the Control Center to translate captions here.", href: `${browser.runtime.getURL("/options.html")}#connect-ai` };
  if (way.on === "yours") return { kind: "model", to: toOf(way, ai), via: viaOf(way) };
  const next = then.find((w): w is Extract<Way, { on: "yours" }> => w.on === "yours");
  return next ? { kind: "browser", fallback: toOf(next, ai), via: viaOf(next) } : { kind: "browser" };
}

/** Ask for what the way needs. Call inside the click, before any await. */
export function askForTranslate(way: TranslateWay, ai?: PictureAi): Promise<boolean> {
  const via = way.kind === "none" ? undefined : way.via;
  if (via === "gemini") return requestAccess([...EDIT_ORIGINS.gemini]);
  if (via === "tagging" && ai?.words?.origins.length) return requestAccess(ai.words.origins);
  // The extras' connection's address was allowed when it was set up; Firefox's OK to send page data is asked again if it was taken back.
  if (via === "extra" && ai?.extra) return requestAccess([...ai.extra.origins]);
  return Promise.resolve(true);
}

/** The text model used for captions: small, fast, and well under a cent a line. */
const GEMINI_TEXT_MODEL = "gemini-flash-latest";

const unquote = (s: string) => s.replace(/^["“]|["”]$/g, "");

interface Asked {
  text: string;
  target: { code: string; name: string };
}

/** The caption in another language, through the one door for AI jobs: the browser where it can, else the connection the way names. */
/**
 * `from`: the keep the caption sits on. The extras' connection never takes a keep
 * marked not for AI, so for a marked one only the browser's own translator
 * or a key of the person's own can do it.
 */
export async function translateCaption(text: string, target: { code: string; name: string }, way: TranslateWay, ai: PictureAi | undefined, from?: Capture): Promise<string> {
  const prompt = `Translate this meme caption into ${target.name}. Keep it short and punchy and keep the joke; if it is in capitals, answer in capitals. Answer with the translation only, nothing else.\n\n${text}`;
  const engines: Engines<Asked, string> = {
    browser: async () => {
      const translator = g.Translator;
      if (!translator) throw new CannotTake("your browser has no translator");
      const detector = g.LanguageDetector ? await g.LanguageDetector.create().catch(() => undefined) : undefined;
      const source = (await detector?.detect(text).catch(() => undefined))?.[0]?.detectedLanguage ?? "en";
      if (source === target.code) return text;
      const pair = { sourceLanguage: source, targetLanguage: target.code };
      const can = await translator.availability(pair).catch(() => "unavailable");
      const elsewhere = way.kind === "browser" && !!way.fallback;
      // Ready now, or worth the language download when there is nothing else to ask.
      if (can === "available" || (can !== "unavailable" && !elsewhere)) return (await (await translator.create(pair)).translate(text)).trim();
      throw new CannotTake(`your browser cannot translate from ${source} to ${target.name}`);
    },
    gemini: async ({ signal }) => {
      const key = ai?.settings.keys.gemini.trim();
      if (!key) throw new Error("no translator is set up");
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3 } }),
        signal,
      });
      if (!res.ok) throw new Error(explainGoogleError(res.status, await res.text().catch(() => "")) ?? `Gemini answered ${res.status}`);
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
      if (!out) throw new Error("Gemini sent no translation back");
      return unquote(out);
    },
    // The extras' connection, as any connection that answers in words.
    extra: async ({ signal }) => {
      const ask = ai?.extra?.runs ? ai.extra.ask : undefined;
      if (!ask) throw new Error("no translator is set up");
      const out = (
        await ask(prompt, signal).catch(async (error: unknown) => {
          // The extras' connection says it waits: every tool and the queue know it at once.
          await extraAiFailed(error);
          throw error;
        })
      ).trim();
      if (!out) throw new Error(`${extraAiName()} sent no translation back`);
      return unquote(out);
    },
    // Any other connection: the model that tags answers in words.
    yours: async () => {
      if (!ai?.words) throw new Error("no translator is set up");
      const out = (await ai.words.ask(prompt)).trim();
      if (!out) throw new Error(`${ai.words.to} sent no translation back`);
      return unquote(out);
    },
  };
  const run = door({ facts: () => factsOf(ai), note: (e) => note(platform(), e).catch(() => undefined) });
  try {
    return (await run("translate", engines, { text, target }, from ? { keeps: [from] } : {})).output;
  } catch (error) {
    if (error instanceof NoWayError) throw new Error("no translator is set up");
    if (error instanceof HeldBack) throw new Error(extraAi()?.heldBack ?? "You marked it not for AI.");
    throw error;
  }
}
