import { type AiSettings, DEFAULT_AI_SETTINGS } from "@gonnakeepthis/ai";
import { describe, expect, it } from "vitest";
import { leavesDevice } from "./ai-core/reads";
import { resolve } from "./ai-core/resolve";
import { factsOfSettings, taggingCardOf, taggingReadiness } from "./ai-features";

/**
 * Tagging is switched on by the AI settings and done through the one door
 * for AI jobs. The door decides from facts; the settings page from
 * taggingReadiness. They must never disagree, or tagging would show as
 * running and send nothing (or the reverse).
 */
const PROVIDERS: AiSettings["provider"][] = ["off", "anthropic", "openai-compatible", "chrome-builtin", "gemini"];
const PRESETS: AiSettings["openaiCompatible"]["preset"][] = ["openrouter", "openai", "ollama", "custom"];
const KEYS = [
  { anthropic: "", openai: "", gemini: "", fal: "" },
  { anthropic: "sk-ant", openai: "", gemini: "", fal: "" },
  { anthropic: "", openai: "sk-or", gemini: "", fal: "" },
  { anthropic: "", openai: "", gemini: "AQ.x", fal: "" },
  { anthropic: "", openai: "", gemini: "", fal: "fal-x" },
  { anthropic: "sk-ant", openai: "sk-or", gemini: "AQ.x", fal: "fal-x" },
];
const BASES = ["https://openrouter.ai/api/v1", "http://localhost:11434/v1", "http://192.168.1.20:1234/v1", "https://gateway.example/v1", ""];
const PREFER: AiSettings["pictures"]["prefer"][] = [undefined, "gemini", "fal", "openrouter"];

function* mixes(): Generator<AiSettings> {
  for (const provider of PROVIDERS)
    for (const keys of KEYS)
      for (const prefer of PREFER) {
        if (provider !== "openai-compatible") {
          yield { ...DEFAULT_AI_SETTINGS, provider, keys, pictures: prefer ? { prefer } : {} };
          continue;
        }
        for (const preset of PRESETS)
          for (const baseUrl of BASES) yield { ...DEFAULT_AI_SETTINGS, provider, keys, pictures: prefer ? { prefer } : {}, openaiCompatible: { preset, baseUrl, model: "some-model", jsonMode: "schema" } };
      }
}

describe("tagging and the door agree", () => {
  it("over every mix of provider, keys, addresses and this browser's OK", () => {
    let n = 0;
    for (const s of mixes())
      for (const consent of [true, false])
        for (const builtin of [true, false, undefined]) {
          const here = { consent, builtin };
          const ready = taggingReadiness(s, here).state === "ready";
          const found = resolve("describe", factsOfSettings(s, here));
          const where = `${s.provider} ${s.openaiCompatible.preset} ${s.openaiCompatible.baseUrl} keys:${Object.values(s.keys).map((k) => (k ? 1 : 0)).join("")} prefer:${s.pictures.prefer} consent:${consent} builtin:${builtin}`;
          expect(!!found.way, where).toBe(ready);
          if (found.way?.on === "yours") {
            // The connection the door names is the one the settings name, and it knows whether anything leaves.
            expect(found.way.engine, where).toBe(taggingCardOf(s));
            expect(!found.way.stays, where).toBe(leavesDevice(taggingCardOf(s)));
          }
          n++;
        }
    expect(n).toBeGreaterThan(2000);
  });
});
