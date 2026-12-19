import { type AiSettings, type EditProviderId, legacyPictureRecord, parseAiSettings, providerOrigins, toStoredAi } from "@gonnakeepthis/ai";
import { TERMS } from "../../ui/copy";
import { pictureAiName, pictureProviders, type Tagging, type TaggingOffer, taggingBlocker, taggingOffer, taggingReadiness } from "../ai-features";
import { extraAi, extraAiKeys } from "../extra-ai";
import type { ExtraAiHere } from "../extras/types";
import { LEDGER_KEY } from "../ai-core/ledger";
import { CATCH_UP_KEY, OFFER_KEY, OWN_MODEL_KEY, type OwnModel, withOwnModel } from "../own-model";
import { AI_SETTINGS_KEY, LEGACY_PICTURE_KEY, migrateAiStore, readAi } from "../ai-settings";
import type { Platform } from "../platform";
import type { EnrichStatusResponse } from "../messages";
import { type Capability, defineFeature, type LeavesLine, type Requirement, worstOf } from "./define";
import { fieldsSetting, isLocalAddress, type StoredSetting } from "./stored";

/** What this device has for AI: tagging and the picture tools in Make. */
export interface AiHere {
  /** The settings as they work here: the browser's own model tags when nothing else was chosen and it is ready. */
  settings: AiSettings;
  /** The settings as stored: what a page saves from, and what travels. */
  stored: AiSettings;
  /** The browser's own model on this device, as last checked. */
  own: OwnModel | undefined;
  /** This device lets the extension reach the tagging provider. */
  consent: boolean;
  /** The Gemini key, which tagging and the picture tools share. */
  geminiKey: string | undefined;
  /** Whether tagging can run here: the one answer every screen shows. */
  tagging: Tagging;
  /** Providers with a picture-editing key (OpenRouter's sign-in counts). */
  pictureKeys: EditProviderId[];
  /** A key already here that could switch tagging on in one tap. */
  offer: TaggingOffer | undefined;
  /** The extras' connection, where it shows on this device (lib/extra-ai.ts). */
  extra?: ExtraAiHere | undefined;
}

const AI_DEFAULTS = parseAiSettings(undefined);

/** The AI record as setting ids. A local AI server (Ollama, LM Studio, a box on the LAN) is this computer's: its whole setup stays here. */
function aiStored(env: { builtinAi: boolean }): StoredSetting {
  const ai = fieldsSetting(AI_SETTINGS_KEY, {
    "ai.provider": { path: ["provider"], fallback: AI_DEFAULTS.provider, ok: (v) => v !== "chrome-builtin" || env.builtinAi },
    "ai.ownModel": { path: ["ownModel"], fallback: AI_DEFAULTS.ownModel },
    "ai.autoEnrich": { path: ["autoEnrich"], fallback: AI_DEFAULTS.autoEnrich },
    "ai.reads": { path: ["reads"], fallback: AI_DEFAULTS.reads },
    "ai.anthropic.model": { path: ["anthropic", "model"], fallback: AI_DEFAULTS.anthropic.model },
    "ai.openai.preset": { path: ["openaiCompatible", "preset"], fallback: AI_DEFAULTS.openaiCompatible.preset },
    "ai.openai.baseUrl": { path: ["openaiCompatible", "baseUrl"], fallback: AI_DEFAULTS.openaiCompatible.baseUrl },
    "ai.openai.model": { path: ["openaiCompatible", "model"], fallback: AI_DEFAULTS.openaiCompatible.model },
    "ai.openai.jsonMode": { path: ["openaiCompatible", "jsonMode"], fallback: AI_DEFAULTS.openaiCompatible.jsonMode },
    "ai.gemini.model": { path: ["gemini", "model"], fallback: AI_DEFAULTS.gemini.model },
    // The ids are older than one store: devices on older builds swap keys under the same names.
    "ai.edit.prefer": { path: ["pictures", "prefer"], fallback: undefined },
    "secret.ai.anthropic": { path: ["keys", "anthropic"], fallback: "" },
    "secret.ai.openai": { path: ["keys", "openai"], fallback: "" },
    "secret.ai.gemini": { path: ["keys", "gemini"], fallback: "" },
    "secret.ai.fal": { path: ["keys", "fal"], fallback: "" },
  });
  // A record not moved yet is read as one store (prepare moves it first; this keeps a missed call from reading keys as removed).
  const current = (raw: unknown) => {
    const keys = raw && typeof raw === "object" ? (raw as { keys?: unknown }).keys : undefined;
    return keys && typeof keys === "object" ? raw : toStoredAi(parseAiSettings(raw));
  };
  const project = ai.project;
  ai.project = (raw) => {
    raw = current(raw);
    const out = project(raw);
    const o = parseAiSettings(raw);
    if (o.openaiCompatible.preset === "ollama" || isLocalAddress(o.openaiCompatible.baseUrl)) {
      const skip = Object.keys(out.values).filter((id) => id.startsWith("ai.openai.") || id === "secret.ai.openai");
      if (o.provider === "openai-compatible") skip.push("ai.provider");
      for (const id of skip) delete out.values[id];
      return { values: out.values, skip };
    }
    return out;
  };
  const apply = ai.apply;
  // The copy of the keys that older builds read is rewritten with every change.
  ai.apply = (raw, changes) => {
    const next = apply(current(raw), changes);
    return next === undefined ? undefined : { ...(next as object), ...readCopy(next) };
  };
  ai.alongside = (next) => ({ [LEGACY_PICTURE_KEY]: legacyPictureRecord(parseAiSettings(next)) });
  ai.prepare = (area) => migrateAiStore(area);
  return ai;
}

/** The tagging keys where builds from before one store read them. */
function readCopy(next: unknown): Record<string, unknown> {
  const s = parseAiSettings(next);
  const o = next as Record<string, Record<string, unknown> | undefined>;
  return {
    anthropic: { ...o.anthropic, apiKey: s.keys.anthropic },
    openaiCompatible: { ...o.openaiCompatible, apiKey: s.keys.openai },
  };
}

/** The key tagging uses, as stored here: the one a section offers to share. */
export function taggingKey(s: AiSettings): { id: string; name: string; value: string } | undefined {
  if (s.provider === "anthropic" && s.keys.anthropic.trim()) return { id: "secret.ai.anthropic", name: "Anthropic key", value: s.keys.anthropic };
  if (s.provider === "gemini" && s.keys.gemini.trim()) return { id: "secret.ai.gemini", name: "Gemini key", value: s.keys.gemini };
  if (s.provider === "openai-compatible" && s.keys.openai.trim() && s.openaiCompatible.preset !== "ollama" && !isLocalAddress(s.openaiCompatible.baseUrl))
    return { id: "secret.ai.openai", name: s.openaiCompatible.preset === "openrouter" ? "OpenRouter key" : "OpenAI-compatible key", value: s.keys.openai };
  return undefined;
}

/** The rows at the foot of the AI settings, for these stored settings. */
export function aiSyncRows(s: AiSettings) {
  const key = taggingKey(s);
  return [
    { ids: ["ai.provider", "ai.ownModel"], label: "Which AI tags what you keep" },
    { ids: ["ai.autoEnrich", "ai.reads"], label: "Read new pictures as I keep them, and from which sources" },
    { ids: ["ai.anthropic.model", "ai.openai.preset", "ai.openai.baseUrl", "ai.openai.model", "ai.openai.jsonMode", "ai.gemini.model"], label: "Models and provider details", note: "A local AI server always stays on its own computer" },
    { ids: ["ai.edit.prefer"], label: "Which AI picture tools use first" },
    ...(extraAi()?.syncRow ? [extraAi()!.syncRow!] : []),
    ...(key ? [{ ids: [key.id], label: `Your ${key.name}`, note: "Travels only inside your encrypted library" }] : []),
  ];
}

/**
 * What leaves this device for tagging, and to whom. The extras' connection
 * is named as the way it goes (ExtraAi.leavesTo).
 */
export const aiLeaves = (t: Tagging, provider?: AiSettings["provider"]): LeavesLine =>
  t.state === "ready"
    ? provider === "extra"
      ? { to: extraAi()?.leavesTo ?? t.label, text: ["each picture you keep from the sources you switched on, its caption and a few lines of the thread, once.", extraAi()?.keeps, "Tags come back and stay here."].filter(Boolean).join(" ") }
      : { to: t.label, text: "each picture you keep from the sources you switched on, its caption and a few lines of the thread around it, once per picture. Tags come back and stay here." }
    : { text: "your pictures and the threads around them, while tagging isn't running on this device." };

/** The picture-tool providers, by name; one key doing both jobs is named once, under tagging. */
function pictureNames(h: Pick<AiHere, "settings" | "tagging" | "pictureKeys">): string[] {
  const taggingOn = h.tagging.state === "ready";
  return h.pictureKeys.filter((p) => !(taggingOn && (p === "openrouter" || (p === "gemini" && h.settings.provider === "gemini")))).map(pictureAiName);
}

/** Who powers AI here, by name: the tagging model, then picture-tool keys. */
export function aiNames(h: Pick<AiHere, "settings" | "tagging" | "pictureKeys">): string[] {
  const t = h.tagging;
  return [...(t.state === "off" ? [] : [t.label]), ...pictureNames(h)];
}

/** AI is one tile over two powers, each judged and explained on its own. */
const AI_CAPABILITIES: readonly Capability<AiHere>[] = [
  {
    id: "tagging",
    label: "Tags and search words for what you keep",
    readiness(h) {
      const t = h.tagging;
      if (t.state === "off") return { state: "off", line: "" };
      if (t.state === "ready") return { state: "ready", line: t.label };
      // The extras' connection waiting is said once, on its own card in the sheet: a wait is not the
      // person's to fix; at most they add a key meanwhile.
      if (h.settings.provider === "extra" && h.extra && t.state === "needs-setup" && t.fact) {
        // A wait passes by itself: off with its line, never needs-you.
        // Taken back is said once, on its own card in the sheet, with its two ways on.
        return { state: "off", line: `${t.label} · ${t.fact}` };
      }
      const missing: Requirement[] = t.state === "needs-key" ? [{ kind: "key", id: t.keyId, name: t.keyName }] : t.allow ? [{ kind: "origins", origins: t.allow }] : [];
      return {
        state: "needs-you",
        // Names everything AI runs on here, so the tile still says who it is.
        line: `${aiNames(h).join(", ")}${t.state === "needs-key" ? " · its key isn't here" : " · can't run here"}`,
        missing,
        why: taggingBlocker(t)!,
      };
    },
    leaves: (h) => aiLeaves(h.tagging, h.settings.provider),
  },
  {
    id: "picture-tools",
    label: "AI tools in Make",
    readiness(h) {
      if (!h.pictureKeys.length) return { state: "off", line: "" };
      return { state: "ready", line: pictureNames(h).join(", ") };
    },
    leaves: (h) =>
      h.pictureKeys.length
        ? { to: h.pictureKeys.map((p) => (p === "extra" ? (extraAi()?.leavesTo ?? pictureAiName(p)) : pictureAiName(p))).join(" or "), text: "the picture you work on and what you typed, only when you click an AI tool in Make." }
        : { text: "your pictures: the AI tools in Make need a key first." },
  },
];

export const aiFeature = defineFeature<AiHere>({
  id: "ai",
  title: TERMS.ai,
  icon: "sparkle",
  section: "ai",
  stores: [
    {
      key: AI_SETTINGS_KEY,
      settings: [
        // A local server's provider and details stay on its computer (see aiStored).
        { id: "ai.provider", sync: "all-devices" },
        { id: "ai.ownModel", sync: "all-devices" },
        { id: "ai.autoEnrich", sync: "all-devices" },
        { id: "ai.reads", sync: "all-devices" },
        { id: "ai.anthropic.model", sync: "all-devices" },
        { id: "ai.openai.preset", sync: "all-devices" },
        { id: "ai.openai.baseUrl", sync: "all-devices" },
        { id: "ai.openai.model", sync: "all-devices" },
        { id: "ai.openai.jsonMode", sync: "all-devices" },
        { id: "ai.gemini.model", sync: "all-devices" },
        { id: "ai.edit.prefer", sync: "all-devices" },
        { id: "secret.ai.anthropic", sync: "secret" },
        { id: "secret.ai.openai", sync: "secret" },
        { id: "secret.ai.gemini", sync: "secret" },
        { id: "secret.ai.fal", sync: "secret" },
      ],
      stored: aiStored,
    },
    // What the AI jobs did here, by month: counts and an estimate of the cost. Each device keeps its own.
    { key: LEDGER_KEY, sync: "this-device" },
    // The browser's own model: whether this device has it and it passed its check, the one-time offer's answer, and the slow catch-up's place. Abilities don't travel.
    { key: OWN_MODEL_KEY, sync: "this-device" },
    { key: OFFER_KEY, sync: "this-device" },
    { key: CATCH_UP_KEY, sync: "this-device" },
  ],
  async here(p: Platform) {
    const got = await p.storage.get([AI_SETTINGS_KEY, LEGACY_PICTURE_KEY, OWN_MODEL_KEY, ...extraAiKeys()]);
    const stored = readAi(got);
    const own = got[OWN_MODEL_KEY] as OwnModel | undefined;
    const settings = withOwnModel(stored, own);
    const origins = providerOrigins(settings);
    // The extras' connection has its own address; Firefox's OK to send page data still counts.
    const consent = settings.provider === "extra" ? await p.permissions.hasDataConsent() : origins.length ? (await p.permissions.has({ origins })) && (await p.permissions.hasDataConsent()) : true;
    const geminiKey = settings.keys.gemini.trim() || undefined;
    const extra = extraAi()?.here(got);
    const here = { consent, builtin: settings.provider === "chrome-builtin" && own ? own.state === "ready" : undefined, ...(extra ? { extra } : {}) };
    return {
      settings,
      stored,
      own,
      consent,
      geminiKey,
      tagging: taggingReadiness(settings, here),
      pictureKeys: pictureProviders(settings, here),
      offer: taggingOffer(settings),
      ...(extra ? { extra } : {}),
    };
  },
  requires(h) {
    const t = h.tagging;
    const out: Requirement[] = [];
    if (h.settings.provider === "chrome-builtin") out.push({ kind: "engine", what: "built-in AI" });
    if (t.state === "needs-key") out.push({ kind: "key", id: t.keyId, name: t.keyName });
    const origins = providerOrigins(h.settings);
    if (origins.length) out.push({ kind: "origins", origins });
    if (h.settings.provider === "extra" && h.extra) out.push({ kind: "origins", origins: [...h.extra.origins] });
    return out;
  },
  // What the extras' connection is judged from (read when asked: the extras may load after this module).
  get watches() {
    return extraAiKeys();
  },
  capabilities: AI_CAPABILITIES,
  readiness: (h) => worstOf(AI_CAPABILITIES, h, { off: "Not connected" }),
  leaves: (h) => aiLeaves(h.tagging, h.settings.provider),
  syncRows: (h) => aiSyncRows(h.stored),
  // The queue: work in progress, not a reason the tile is or isn't ready.
  async detail(h, p) {
    if (h.tagging.state !== "ready") return undefined;
    const status = await p.messages.send<EnrichStatusResponse | undefined>({ type: "gonnakeepthis/enrich-status" }).catch(() => undefined);
    const waiting = status?.jobs.filter((j) => j.status === "queued" || j.status === "running").length ?? 0;
    return waiting ? `${waiting} waiting` : undefined;
  },
  commands: [
    { id: "ai", group: "Settings", icon: "sparkle", label: "Tagging settings", keywords: "claude openrouter key tags model", run: (p) => p.pages.open("/options.html#ai") },
    { id: "connect-ai", group: "Settings", icon: "sparkle", label: "Connect AI", keywords: "gemini fal openrouter anthropic edit key tagging", run: (p) => p.pages.open("/options.html#connect-ai") },
  ],
  e2e: ["ai-scan", "maker"],
});
