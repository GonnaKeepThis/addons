import { hasAccess, hasDataConsent } from "./permissions";
import { extraAi, extraAiHere, extraAiName } from "./extra-ai";
import type { ExtraAiHere } from "./extras/types";
import { isLocalAddress } from "./features/stored";
import type { AiProvider } from "@gonnakeepthis/core";
import { type Facts, factsFrom, type Tagger } from "./ai-core/facts";
import type { ConnectionId, JobId } from "./ai-core/jobs";
import { leavesDevice } from "./ai-core/reads";
import type { ReadingAi } from "./ai-core/reads-words";
import { resolve, type Way } from "./ai-core/resolve";
import { ANTHROPIC_MODELS, type AiSettings, createProvider, keyedProviders, EDIT_ORIGINS, estimateCostUsd, estimateItemTokens, DEFAULT_GEMINI_TAGGING_MODEL, type EditProviderId, OPENAI_COMPATIBLE_PRESETS, providerOrigin, providerOrigins } from "@gonnakeepthis/ai";

/**
 * Whether tagging can run in this browser: the one answer every screen
 * shows (the map, the Your AI sheet, Settings, the queue). The choice of
 * provider and model may arrive from another device through settings sync
 * while its key, the browser's OK to send data, or the browser's own model
 * stay where they are, so "chosen" is not "usable".
 */
export type Tagging =
  | { state: "off" }
  | { state: "ready"; label: string }
  /** Chosen (here or on another device), but its key is not in this browser. */
  | { state: "needs-key"; label: string; keyId: "secret.ai.anthropic" | "secret.ai.openai" | "secret.ai.gemini"; keyName: string }
  /** Chosen, but something else this browser must allow or have is missing. */
  | {
      state: "needs-setup";
      label: string;
      why: string;
      /** When set, the fix is the browser's permission for these. */ allow?: string[];
      /** The short fact a row shows instead of "chosen, but …" (the extras' connection waiting: nothing for the person to fix). */
      fact?: string;
      /** The extras' connection is chosen and not on this device at all (ExtraAi.absent). */
      absent?: true;
    };

export interface TaggingHere {
  /** This browser lets the extension reach the provider (its site access, and Firefox's OK to send data). */
  consent: boolean;
  /** Chrome's built-in model: undefined when not known yet. */
  builtin?: boolean | undefined;
  /** The extras' connection, where it shows on this device (lib/extra-ai.ts). */
  extra?: ExtraAiHere | undefined;
}

/** The provider the settings describe, with the extras' connection reachable where it runs. */
export const providerOf = (s: AiSettings, here: Pick<TaggingHere, "extra">, fetchFn?: typeof fetch): AiProvider | undefined =>
  s.provider === "extra" ? (here.extra?.runs ? here.extra.tagger(fetchFn) : undefined) : createProvider(s, fetchFn);

/** The picture providers here: the person's own keys, then the extras' connection while it runs. */
export const pictureProviders = (s: AiSettings, here: Pick<TaggingHere, "extra">): EditProviderId[] => [
  ...keyedProviders(s),
  ...(here.extra?.runs && extraAi()?.pictures ? (["extra"] as const) : []),
];

/** A picture-tool provider by name. */
export const pictureAiName = (p: EditProviderId): string => (p === "extra" ? extraAiName() : PICTURE_AI_NAMES[p]);

export function aiLabel(s: AiSettings): string {
  if (s.provider === "anthropic") return ANTHROPIC_MODELS.find((m) => m.id === s.anthropic.model)?.label.replace(/ \(.*\)$/, "") ?? s.anthropic.model;
  if (s.provider === "openai-compatible") return `${OPENAI_COMPATIBLE_PRESETS[s.openaiCompatible.preset].label} · ${s.openaiCompatible.model}`;
  if (s.provider === "chrome-builtin") return "On this device";
  if (s.provider === "gemini") return s.gemini.model === DEFAULT_GEMINI_TAGGING_MODEL ? "Gemini Flash" : `Gemini · ${s.gemini.model}`;
  if (s.provider === "extra") return extraAiName();
  return "Off";
}

export function taggingReadiness(s: AiSettings, here: TaggingHere): Tagging {
  if (s.provider === "off") return { state: "off" };
  const label = aiLabel(s);
  if (s.provider === "chrome-builtin") {
    return here.builtin === false ? { state: "needs-setup", label, why: "your browser has no built-in AI" } : { state: "ready", label };
  }
  if (s.provider === "extra") {
    // Chosen here or on another device: it runs only where the extras say it may.
    const h = here.extra;
    const absent = extraAi()?.absent ?? { why: "this build can't use it", fact: "not in this build" };
    if (!h) return { state: "needs-setup", label, why: absent.why, fact: absent.fact, absent: true };
    if (h.blocked) return { state: "needs-setup", label, why: h.blocked.why, fact: h.blocked.fact };
    if (!here.consent) return { state: "needs-setup", label, why: "Firefox hasn't allowed sending what you keep", allow: [...h.origins] };
    if (!h.runs) return { state: "needs-setup", label, why: h.busy?.why ?? "it is busy right now", fact: h.busy?.fact ?? "busy · tried again by itself" };
    return { state: "ready", label };
  }
  if (!createProvider(s)) {
    if (s.provider === "gemini") return { state: "needs-key", label, keyId: "secret.ai.gemini", keyName: "Gemini key" };
    if (s.provider === "anthropic") return { state: "needs-key", label, keyId: "secret.ai.anthropic", keyName: "Anthropic key" };
    const preset = OPENAI_COMPATIBLE_PRESETS[s.openaiCompatible.preset];
    if (preset.needsKey && !s.keys.openai.trim()) return { state: "needs-key", label, keyId: "secret.ai.openai", keyName: `${preset.label} key` };
    return { state: "needs-setup", label, why: "its address or model is missing" };
  }
  if (providerOrigin(s) && !here.consent) return { state: "needs-setup", label, why: "this device hasn't allowed reaching it yet", allow: providerOrigins(s) };
  return { state: "ready", label };
}

/** What this browser allows and has, for taggingReadiness. */
export async function taggingHere(s: AiSettings): Promise<TaggingHere> {
  const origins = providerOrigins(s);
  const extra = await extraAiHere().catch(() => undefined);
  // The extras' connection has its own address (allowed when it was set up), but Firefox's OK to send page data can be taken back later.
  const consent = s.provider === "extra" ? await hasDataConsent() : origins.length ? await hasAccess(origins) : true;
  return { consent, ...(extra ? { extra } : {}) };
}

/**
 * The facts every AI job is decided from (lib/ai-core), as the AI settings
 * and this browser give them. Tagging runs exactly when these facts have a
 * way to describe a picture: one answer, asked two ways, kept equal by a test.
 */
export function factsOfSettings(s: AiSettings, here: TaggingHere, translator = false): Facts {
  const tagging = taggingReadiness(s, here);
  return factsFrom({ tagger: taggerOf(tagging, taggingCardOf(s)), keyed: pictureProviders(s, here), prefer: s.pictures.prefer, translator });
}

/** The same, asking this browser what it allows. */
export async function factsHere(s: AiSettings): Promise<Facts> {
  return factsOfSettings(s, await taggingHere(s));
}

const READER_NAMES: Partial<Record<AiCardId, string>> = { anthropic: "Claude", gemini: "Gemini", openrouter: "OpenRouter", openai: "OpenAI" };

/**
 * The AI that reads keeps somewhere else, with the sources switched on for
 * it. Undefined while no such AI can run here (none connected, its key is
 * not on this device, or it stays on the person's own computer): then
 * nothing about reading is shown anywhere.
 */
export function readingAiOf(s: AiSettings, here: TaggingHere): ReadingAi | undefined {
  const card = taggingCardOf(s);
  if (!card || !leavesDevice(card)) return undefined;
  if (taggingReadiness(s, here).state !== "ready") return undefined;
  return { name: card === "extra" ? extraAiName() : (READER_NAMES[card] ?? "The AI"), reads: s.reads };
}

/** The same, asking this browser what it allows. */
export async function readingAiHere(s: AiSettings): Promise<ReadingAi | undefined> {
  return readingAiOf(s, await taggingHere(s));
}

/** The tagging provider, only when it can run in this browser (the queue, the Try and Tag buttons). */
export async function taggingProvider(s: AiSettings): Promise<AiProvider | undefined> {
  const here = await taggingHere(s);
  if (taggingReadiness(s, here).state !== "ready") return undefined;
  return providerOf(s, here);
}

/**
 * A key the user already has here that could switch tagging on, offered in
 * one tap where tagging isn't set up. Never used silently: nothing is sent
 * until the user takes the offer. Today: the Gemini key from picture AI.
 */
export interface TaggingOffer {
  provider: "gemini";
  keyName: string;
  last4: string;
  /** Where the pictures would go, for the "leaves this browser" line. */
  to: string;
  /** About this much per picture, in dollars. */
  perItem: number | undefined;
  origins: string[];
}

export function taggingOffer(s: AiSettings): TaggingOffer | undefined {
  const key = s.keys.gemini.trim();
  if (s.provider !== "off" || !key) return undefined;
  return {
    provider: "gemini",
    keyName: "Gemini key",
    last4: key.slice(-4),
    to: "Google (Gemini)",
    perItem: estimateCostUsd(s.gemini.model, estimateItemTokens()),
    origins: [...EDIT_ORIGINS.gemini],
  };
}

/** The settings after taking the offer: tagging on with that provider, new pictures read as they are kept. */
export function acceptOffer(s: AiSettings, offer: TaggingOffer): AiSettings {
  return { ...s, provider: offer.provider, autoEnrich: true };
}

/** In plain words, for the line under a feature. */
export function taggingBlocker(t: Tagging): string | undefined {
  if (t.state === "needs-key") return `chosen on another device; its ${t.keyName} isn't on this device`;
  if (t.state === "needs-setup") return t.fact ?? `chosen, but ${t.why}`;
  return undefined;
}

/**
 * What the user's AI connections switch on, in the words the product uses
 * where each feature lives. One list, read by the "Your AI" sheet; the tools
 * themselves ask the same questions at their point of use.
 */
export interface AiFeature {
  id: "tagging" | "edit" | "translate" | "cutout" | "read-text";
  label: string;
  on: boolean;
  /** Who powers it now, or what would switch it on. */
  by: string;
  /** The connection doing it now, matching a card in the AI sheet (none: built in, or the browser). */
  who?: AiCardId;
}

const PICTURE_AI_NAMES: Record<Exclude<EditProviderId, "extra">, string> = { gemini: "Gemini", fal: "fal", openrouter: "OpenRouter", openai: "OpenAI" };
const list = (ps: readonly string[]) => (ps.length <= 1 ? (ps[0] ?? "") : `${ps.slice(0, -1).join(", ")} or ${ps.at(-1)}`);

export function aiFeatures(
  tagging: Tagging,
  keyed: readonly EditProviderId[],
  prefer: EditProviderId | undefined,
  browserTranslates: boolean,
  /** Which connection tags, when tagging runs (taggingCardOf). */
  taggingWho?: AiCardId,
  /** The extras' connection waiting by itself ("waits until 1 January"): the picture tools say that, not "needs a key". */
  extraWaits?: string,
): AiFeature[] {
  // Who does what is one decision for the whole product (lib/ai-core); this list is its wording for the sheet.
  const tagger = taggerOf(tagging, taggingWho);
  const facts = factsFrom({ tagger, keyed, prefer, translator: browserTranslates });
  const way = (job: JobId) => resolve(job, facts).way;
  const who = (w: Way | undefined): AiCardId | undefined => (w?.on !== "yours" ? undefined : w.engine === tagger?.id && !keyed.includes(w.engine as EditProviderId) ? taggingWho : w.engine);
  const taggingOn = !!way("describe");
  const tagWho = taggingOn ? taggingWho : undefined;
  const edit = way("edit-picture");
  const cut = way("cut-out");
  const translate = way("translate");
  const translateWho = who(translate);
  return [
    { id: "read-text", label: "Read the text on pictures", on: true, by: "built in, on this device" },
    {
      id: "tagging",
      label: "Tags and search words for what you keep",
      on: taggingOn,
      ...(tagWho ? { who: tagWho } : {}),
      by: taggingOn && tagger
        ? tagger.label
        : (taggingBlocker(tagging) ?? (keyed.includes("gemini") ? "your Gemini key can do it too: one tap below" : "needs an Anthropic, OpenRouter, OpenAI or Gemini key")),
    },
    {
      id: "edit",
      label: "Clean up, change a part, and Ask in Make",
      on: !!edit,
      ...(edit?.on === "yours" ? { who: edit.engine } : {}),
      by: edit?.on === "yours" ? edit.name : extraWaits ? `${extraWaits} · or a key of your own` : "needs a Gemini or OpenRouter key",
    },
    {
      id: "translate",
      label: "Translate captions",
      // Any key that can answer in words does it: Gemini first, else the model that tags.
      on: !!translate,
      ...(translateWho ? { who: translateWho } : {}),
      by: !translate ? "needs any AI key (Chrome translates by itself)" : translate.on === "device" ? "your browser" : wayName(translate, tagger),
    },
    // Only fal cuts out, and fal is no longer offered: the line stays only for a fal key already here.
    ...(cut?.on === "yours" ? [{ id: "cutout" as const, label: "Cut-outs with a see-through background", on: true, who: cut.engine, by: cut.name }] : []),
  ];
}

/** The tagging connection as the facts take it. Without a card it still counts, under a name of its own. */
export function taggerOf(tagging: Tagging, card: AiCardId | undefined): Tagger | undefined {
  if (tagging.state === "off") return undefined;
  return { id: card ?? (tagging.label === "On this device" ? "device" : "other"), label: tagging.label, state: tagging.state };
}

/** A connection's name where it answers in words: the tagging model by its label, Gemini's key as Gemini. */
export function wayName(w: Extract<Way, { on: "yours" }>, tagger: Tagger | undefined): string {
  return w.engine !== "gemini" && w.engine === tagger?.id ? tagger.label : w.name;
}

/**
 * One card per AI connection in the AI sheet: every provider shown alike,
 * whichever job it was first connected for. fal and Chrome's built-in model
 * are no longer offered: their cards show only where one is already set up.
 */
export type AiCardId = ConnectionId;

export interface AiCard {
  id: AiCardId;
  /** The provider, as the person knows it. */
  name: string;
  /** Who receives what is sent, for the "leaves this device" line; none when it stays here. */
  to?: string;
  /** The stored key, masked; or where a key-less connection lives. */
  fact: string;
  /** The model it tags with, when it tags. */
  model?: string;
  /** The setting id of its key (where it lives, Remove). None: no key. */
  keyId?:
    | "secret.ai.anthropic"
    | "secret.ai.openai"
    | "secret.ai.gemini"
    | "secret.ai.fal";
  /** What it does now, in the order of the list above it. */
  does: AiFeature["id"][];
  /** It can tag what you keep (so tagging settings belong to it). */
  canTag: boolean;
}

export const maskKey = (s: string) =>
  s.length > 8 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/** The card for the tagging connection's settings (anthropic, an OpenAI-compatible server, Gemini, this computer). */
export function taggingCardOf(s: AiSettings): AiCardId | undefined {
  if (s.provider === "anthropic") return "anthropic";
  if (s.provider === "gemini") return "gemini";
  if (s.provider === "chrome-builtin") return "device";
  if (s.provider === "extra") return "extra";
  if (s.provider === "openai-compatible") return compatibleCard(s);
  return undefined;
}

function compatibleCard(s: AiSettings): AiCardId {
  const o = s.openaiCompatible;
  if (o.preset === "ollama" || isLocalAddress(o.baseUrl)) return "local";
  return o.preset === "openrouter"
    ? "openrouter"
    : o.preset === "openai"
      ? "openai"
      : "other";
}

/** The connections stored here, the one that tags first, then picture keys; each with what it does now. */
export function aiCards(
  s: AiSettings,
  features: readonly AiFeature[],
  /** The extras' connection, where it shows here. */
  extra?: ExtraAiHere,
): AiCard[] {
  const does = (id: AiCardId) =>
    features.filter((f) => f.on && f.who === id).map((f) => f.id);
  const cards: AiCard[] = [];
  const add = (c: Omit<AiCard, "does">) =>
    cards.push({ ...c, does: does(c.id) });
  const tagModel = (id: AiCardId, model: string) =>
    features.some((f) => f.id === "tagging" && f.who === id) ? { model } : {};

  if (s.keys.anthropic.trim())
    add({
      id: "anthropic",
      name: "Anthropic",
      to: "Anthropic",
      fact: `key ${maskKey(s.keys.anthropic.trim())}`,
      ...tagModel(
        "anthropic",
        ANTHROPIC_MODELS.find((m) => m.id === s.anthropic.model)?.label.replace(
          / \(.*\)$/,
          "",
        ) ?? s.anthropic.model,
      ),
      keyId: "secret.ai.anthropic",
      canTag: true,
    });
  const o = s.openaiCompatible;
  const openaiKey = s.keys.openai.trim();
  const cid = compatibleCard(s);
  if (cid === "local") {
    if (s.provider === "openai-compatible")
      add({
        id: "local",
        name: "Your own AI server",
        // On this computer it stays here; on another box on the network, that box is where it goes.
        ...(/^(localhost|127\.|\[::1\])/.test(hostOf(o.baseUrl))
          ? {}
          : { to: hostOf(o.baseUrl) }),
        fact: hostOf(o.baseUrl),
        ...tagModel("local", o.model),
        canTag: true,
      });
  } else if (
    openaiKey ||
    (s.provider === "openai-compatible" && cid === "other" && o.baseUrl)
  ) {
    const name =
      cid === "openrouter"
        ? "OpenRouter"
        : cid === "openai"
          ? "OpenAI"
          : hostOf(o.baseUrl) || "AI server";
    add({
      id: cid,
      name,
      to: name,
      fact: openaiKey
        ? `key ${maskKey(openaiKey)}`
        : hostOf(o.baseUrl),
      ...tagModel(cid, o.model),
      ...(openaiKey ? { keyId: "secret.ai.openai" as const } : {}),
      canTag: true,
    });
  }
  if (s.keys.gemini.trim())
    add({
      id: "gemini",
      name: "Google Gemini",
      to: "Google",
      fact: `key ${maskKey(s.keys.gemini.trim())}`,
      keyId: "secret.ai.gemini",
      canTag: true,
    });
  if (s.keys.fal.trim())
    add({
      id: "fal",
      name: "fal",
      to: "fal",
      fact: `key ${maskKey(s.keys.fal.trim())}`,
      keyId: "secret.ai.fal",
      canTag: false,
    });
  // Stopped (everywhere, or on this device): no card; its offer comes back instead.
  const x = extraAi();
  if (x && extra && !extra.stopped)
    add({
      id: "extra",
      name: x.name,
      to: x.leavesTo,
      fact: extra.fact,
      canTag: true,
    });
  if (s.provider === "chrome-builtin")
    add({
      id: "device",
      name: "This device",
      fact: "Chrome's own model, no key",
      canTag: true,
    });

  // The one that tags first, then the rest as stored; unused ones last.
  // Chosen for tagging comes first even while it can't run here: its card says why.
  const tagger =
    features.find((f) => f.id === "tagging" && f.who)?.who ??
    (s.provider === "off" ? undefined : taggingCardOf(s));
  return cards.sort((a, b) => rank(a) - rank(b));
  function rank(c: AiCard) {
    return c.id === tagger ? 0 : c.does.length ? 1 : 2;
  }
}

const JOB: Record<AiFeature["id"], string> = {
  "read-text": "reading the text on pictures",
  tagging: "tagging what you keep",
  edit: "picture tools in Make",
  translate: "translating captions",
  cutout: "cut-outs with a see-through background",
};
const SENT: Partial<Record<AiFeature["id"], string>> = {
  tagging:
    "each picture you keep from the sources you switched on, its caption and a few lines of the thread around it, once per picture",
  edit: "a picture, when you run a tool in Make",
  cutout: "a picture, when you run a tool in Make",
  translate: "a caption, when you translate it",
};

const sentence = (parts: string[]) => {
  const t =
    parts.length <= 1
      ? (parts[0] ?? "")
      : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return t ? `${t[0]!.toUpperCase()}${t.slice(1)}.` : "";
};

/** What a card's connection does now, as one sentence ("" when nothing). */
export const cardDoes = (c: AiCard): string =>
  sentence(c.does.map((d) => JOB[d]));

/** What is sent to it, and when; tagging that reads only on request says so. */
export function cardSends(c: AiCard, autoEnrich: boolean): string {
  const lines = [
    ...new Set(
      c.does
        .map((d) =>
          d === "tagging" && !autoEnrich
            ? "a picture, its caption and a few lines of the thread around it, when you ask for tags"
            : SENT[d],
        )
        .filter((x): x is string => !!x),
    ),
  ];
  return lines.join("; ");
}
