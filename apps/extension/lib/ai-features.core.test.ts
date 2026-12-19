import { actionAvailability, type EditProviderId } from "@gonnakeepthis/ai";
import { describe, expect, it } from "vitest";
import { type AiCardId, type AiFeature, aiFeatures, pictureAiName, type Tagging, taggingBlocker } from "./ai-features";

/**
 * The AI sheet's list of what each connection does was a decision of its own
 * until lib/ai-core. This is that list as it was written by hand, kept here
 * so the one decision is checked against it over every mix of connections.
 */
function before(
  tagging: Tagging,
  keyed: readonly EditProviderId[],
  prefer: EditProviderId | undefined,
  browserTranslates: boolean,
  /** Which connection tags, when tagging runs (taggingCardOf). */
  taggingWho?: AiCardId,
): AiFeature[] {
  const edit = actionAvailability("ask", keyed, prefer);
  const cut = actionAvailability("cut-out", keyed, prefer);
  const taggingOn = tagging.state === "ready";
  const tagWho = taggingOn ? taggingWho : undefined;
  const translateWho: AiCardId | undefined = browserTranslates
    ? undefined
    : keyed.includes("gemini")
      ? "gemini"
      : tagging.state === "ready" && tagging.label !== "On this device"
        ? tagWho
        : undefined;
  return [
    { id: "read-text", label: "Read the text on pictures", on: true, by: "built in, on this device" },
    {
      id: "tagging",
      label: "Tags and search words for what you keep",
      on: taggingOn,
      ...(tagWho ? { who: tagWho } : {}),
      by: taggingOn
        ? tagging.label
        : (taggingBlocker(tagging) ?? (keyed.includes("gemini") ? "your Gemini key can do it too: one tap below" : "needs an Anthropic, OpenRouter, OpenAI or Gemini key")),
    },
    {
      id: "edit",
      label: "Clean up, change a part, and Ask in Make",
      on: edit.ok,
      ...(edit.ok ? { who: edit.model.provider as AiCardId } : {}),
      by: edit.ok ? pictureAiName(edit.model.provider) : "needs a Gemini or OpenRouter key",
    },
    {
      id: "translate",
      label: "Translate captions",
      // Any key that can answer in words does it: Gemini first, else the model that tags.
      on: browserTranslates || keyed.includes("gemini") || (taggingOn && tagging.label !== "On this device"),
      ...(translateWho ? { who: translateWho } : {}),
      by: browserTranslates
        ? "your browser"
        : keyed.includes("gemini")
          ? "Gemini"
          : taggingOn && tagging.label !== "On this device"
            ? tagging.label
            : "needs any AI key (Chrome translates by itself)",
    },
    // Only fal cuts out, and fal is no longer offered: the line stays only for a fal key already here.
    ...(cut.ok
      ? [{ id: "cutout" as const, label: "Cut-outs with a see-through background", on: true, who: cut.model.provider as AiCardId, by: pictureAiName(cut.model.provider) }]
      : []),
  ];
}

const TAGGING: Tagging[] = [
  { state: "off" },
  { state: "ready", label: "Claude Sonnet 5.5" },
  { state: "ready", label: "Gemini Flash" },
  { state: "ready", label: "OpenRouter · x/y" },
  { state: "ready", label: "On this device" },
  { state: "needs-key", label: "Gemini Flash", keyId: "secret.ai.gemini", keyName: "Gemini key" },
  { state: "needs-setup", label: "Claude Sonnet 5.5", why: "this device hasn't allowed reaching it yet" },
];
const CARD: Record<string, AiCardId | undefined> = { "Claude Sonnet 5.5": "anthropic", "Gemini Flash": "gemini", "OpenRouter · x/y": "openrouter", "On this device": "device" };
const KEYED: EditProviderId[][] = [[], ["gemini"], ["fal"], ["openrouter"], ["gemini", "fal"], ["gemini", "openrouter"], ["fal", "openrouter"], ["gemini", "fal", "openrouter"]];
const PREFER: (EditProviderId | undefined)[] = [undefined, "gemini", "fal", "openrouter"];

describe("the AI sheet's list reads from the one decision", () => {
  it("says the same as the hand-written list did, for every mix of connections", () => {
    let checked = 0;
    for (const tagging of TAGGING)
      for (const keyed of KEYED)
        for (const prefer of PREFER)
          for (const translator of [false, true])
            for (const withCard of [true, false]) {
              const card = withCard && tagging.state !== "off" ? CARD[tagging.label] : undefined;
              // A Gemini or OpenRouter tagger that is ready always has its key here, so it is among the picture keys too.
              if (tagging.state === "ready" && tagging.label === "Gemini Flash" && !keyed.includes("gemini")) continue;
              if (tagging.state === "ready" && tagging.label === "OpenRouter · x/y" && !keyed.includes("openrouter")) continue;
              expect(aiFeatures(tagging, keyed, prefer, translator, card), JSON.stringify({ tagging, keyed, prefer, translator, card })).toEqual(before(tagging, keyed, prefer, translator, card));
              checked++;
            }
    expect(checked).toBeGreaterThan(400);
  });
});
