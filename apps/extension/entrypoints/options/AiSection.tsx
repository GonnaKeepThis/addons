import { formatDate } from "../../ui/time";
import { SyncFooter } from "./SyncFooter";
import { KeyShare, keyHome, useKeyTravel } from "./KeyScope";
import { TaggingOfferCard } from "./TaggingOfferCard";
import { useExtraAi } from "../../ui/useExtraAi";
import { extraAi } from "../../lib/extra-ai";
import { aiLeaves, aiSyncRows, taggingKey } from "../../lib/features";
import { aiWatch } from "../../lib/ai-settings";
import { platform } from "../../lib/platform";
import {
  ANTHROPIC_MODELS,
  type AiSettings,
  chromeBuiltinAvailability,
  type BuiltinAvailability,
  DEFAULT_AI_SETTINGS,
  DEFAULT_GEMINI_TAGGING_MODEL,
  estimateCostUsd,
  estimateItemTokens,
  INTENT_VOCABULARY,
  isEnrichedBy,
  OPENAI_COMPATIBLE_PRESETS,
  type OpenAiPreset,
  providerOrigins,
} from "@gonnakeepthis/ai";
import { useEffect, useRef, useState } from "react";
import { UnsavedMark, useUnsavedChanges } from "../../ui/components";
import { loadAiSettings, loadUsage, resetUsage, saveTagging, type UsageTally } from "../../lib/ai-settings";
import type { EnrichRequest, EnrichResponse, EnrichStatusRequest, EnrichStatusResponse } from "../../lib/messages";
import { requestAccess } from "../../lib/permissions";
import { leavesDevice, unreadNow } from "../../lib/ai-core/reads";
import { aiLabel, providerOf, taggingCardOf, taggingHere, taggingOffer, taggingReadiness } from "../../lib/ai-features";
import { getStorage } from "../../lib/storage";
import { type AiKeyKind, explainAiError } from "../../lib/credentials";
import { Leaves } from "../../ui/components";
import { OwnModelOffer } from "../../ui/OwnModelOffer";
import { OWN_MODEL_KEY, type OwnModel, ownReady, withOwnModel } from "../../lib/own-model";

type Status = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "ok"; text: string } | { kind: "error"; text: string };

/** Asks for the provider's origins. Must run in the click handler (user gesture). */
function ensureOrigin(settings: AiSettings): Promise<boolean> {
  const origins = providerOrigins(settings);
  if (origins.length === 0) return Promise.resolve(true);
  return requestAccess(origins);
}

export function AiSection() {
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [usage, setUsage] = useState<UsageTally>();
  const [builtin, setBuiltin] = useState<BuiltinAvailability>();
  const [pendingCount, setPendingCount] = useState<number>();
  const [saved, setSaved] = useState<string>();
  const [queuedAt, setQueuedAt] = useState(0);
  const [consent, setConsent] = useState(true);
  /** The browser's own model on this device, as the background last checked it. */
  const [own, setOwn] = useState<OwnModel>();
  useEffect(() => {
    const p = platform();
    const read = () => void p.storage.get([OWN_MODEL_KEY]).then((got) => setOwn(got[OWN_MODEL_KEY] as OwnModel | undefined));
    read();
    return p.storage.watch([OWN_MODEL_KEY], read);
  }, []);
  /** The one Gemini key, as stored now (the form may hold an older copy). */
  const [geminiKey, setGeminiKey] = useState<string>();
  const sectionRef = useRef<HTMLElement>(null);
  /** The extras' AI connection, where it shows here. */
  const extra = useExtraAi();

  useEffect(() => {
    void (async () => {
      const stored = await loadAiSettings();
      setSettings(stored);
      setSaved(JSON.stringify(stored));
      setUsage(await loadUsage());
      setBuiltin(await chromeBuiltinAvailability());
      const here = await taggingHere(stored);
      setConsent(here.consent);
      setGeminiKey(stored.keys.gemini.trim() || undefined);
      setLoaded(true);
    })();
  }, []);

  // Settings sync (or another tab) can change these while the page is open: follow, unless the form has unsaved edits.
  const savedRef = useRef<string | undefined>(undefined);
  const formRef = useRef<string>("");
  savedRef.current = saved;
  formRef.current = JSON.stringify(settings);
  useEffect(() => {
    return platform().storage.watch(aiWatch(), () => {
      void loadAiSettings().then(async (stored) => {
        setGeminiKey(stored.keys.gemini.trim() || undefined);
        if (savedRef.current !== undefined && formRef.current !== savedRef.current) return;
        setSettings(stored);
        setSaved(JSON.stringify(stored));
        setConsent((await taggingHere(stored)).consent);
      });
    });
  }, []);

  // How many saved items the current provider has not tagged yet.
  useEffect(() => {
    if (!loaded) return;
    const provider = providerOf(withGemini(settings), { extra });
    if (!provider) return setPendingCount(undefined);
    void getStorage()
      .listCaptures()
      .then((all) => setPendingCount(unreadNow(all, settings.reads, (c) => isEnrichedBy(c, provider), leavesDevice(taggingCardOf(settings))).length));
  }, [loaded, settings, geminiKey, extra]);

  /** The form shows tagging; the Gemini key it uses is the one stored now. */
  const withGemini = (s: AiSettings): AiSettings => ({ ...s, keys: { ...s.keys, gemini: geminiKey ?? "" } });
  const savedProvider = saved === undefined ? undefined : (JSON.parse(saved) as AiSettings).provider;
  const patch = (next: Partial<AiSettings>) => setSettings((s) => ({ ...s, ...next }));
  const patchOpenAi = (next: Partial<AiSettings["openaiCompatible"]>) =>
    setSettings((s) => ({ ...s, openaiCompatible: { ...s.openaiCompatible, ...next } }));

  const onSave = async () => {
    // Checked before the access request, which must stay inside the click.
    const url = settings.provider === "openai-compatible" ? settings.openaiCompatible.baseUrl : undefined;
    if (url !== undefined && !/^https?:\/\/[^\s/]+/i.test(url.trim())) {
      setStatus({ kind: "error", text: "The server address must be a web address, like https://openrouter.ai/api/v1 or http://localhost:11434/v1." });
      return;
    }
    if (!(await ensureOrigin(settings))) {
      setStatus({ kind: "error", text: "Without access to the provider's address the extension cannot reach it." });
      return;
    }
    const stored = await saveTagging(settings);
    setSettings(stored);
    setSaved(JSON.stringify(stored));
    setStatus({ kind: "ok", text: "Applied." });
  };
  const dirty = loaded && saved !== undefined && JSON.stringify(settings) !== saved;
  useUnsavedChanges(dirty, () => void onSave(), sectionRef);

  const onTest = async () => {
    const provider = providerOf(withGemini(settings), { extra });
    if (!provider)
      return setStatus({
        kind: "error",
        text: settings.provider === "extra" ? `${aiLabel(settings)} isn't on for this device now.` : "Fill in the provider details first.",
      });
    // Started inside the click; the browser may show its access prompt meanwhile.
    const access = ensureOrigin(settings);
    setStatus({ kind: "busy", text: "Checking access to the provider…" });
    if (!(await access)) return setStatus({ kind: "error", text: "Permission to reach the provider was refused." });
    setStatus({ kind: "busy", text: "Asking the model…" });
    try {
      const { result } = await provider.enrich({
        frames: [],
        media: { mimeType: "image/png", animated: false },
        source: { site: "reddit", community: "ProgrammerHumor" },
        context: {
          postTitle: "My code compiled on the first try",
          parentText: "Did you run the tests though?",
          replies: ["the tests:", "lmao"],
          score: 4200,
        },
        intentVocabulary: INTENT_VOCABULARY,
      });
      setStatus({ kind: "ok", text: `Works. Sample answer: ${result.intents.join(", ") || "(no intents)"}.` });
    } catch (error) {
      const who = settings.provider === "anthropic" ? "anthropic" : settings.provider === "gemini" ? "gemini" : settings.provider === "openai-compatible" && ["openrouter", "openai"].includes(settings.openaiCompatible.preset) ? settings.openaiCompatible.preset : "other";
      setStatus({ kind: "error", text: explainAiError(error instanceof Error ? error.message : String(error), who as AiKeyKind | "other") });
    }
  };

  const onEnrichAll = async () => {
    if (!(await ensureOrigin(settings))) return setStatus({ kind: "error", text: "Permission to reach the provider was refused." });
    const stored = await saveTagging(settings);
    setSettings(stored);
    setSaved(JSON.stringify(stored));
    const response = await platform().messages.send<EnrichResponse>({
      type: "gonnakeepthis/enrich",
      ids: "all-unenriched",
    } satisfies EnrichRequest);
    if (response.ok) setQueuedAt(Date.now());
    setStatus(
      response.ok
        ? { kind: "ok", text: `Queued ${response.queued} item${response.queued === 1 ? "" : "s"}. They are tagged in the background.` }
        : { kind: "error", text: response.error },
    );
  };

  const model =
    settings.provider === "anthropic"
      ? settings.anthropic.model
      : settings.provider === "openai-compatible"
        ? settings.openaiCompatible.model
        : settings.provider === "gemini"
          ? settings.gemini.model
          : "";
  const perItem = estimateCostUsd(model, estimateItemTokens());
  const preset = OPENAI_COMPATIBLE_PRESETS[settings.openaiCompatible.preset];

  const travel = useKeyTravel();
  if (!loaded) return null;
  // Never set up here: the guided sheet comes first and the full form folds away.
  /** The saved choice as it works here: with nothing chosen, the browser's own model where it is ready. */
  const working = saved === undefined ? undefined : withOwnModel(withGemini(JSON.parse(saved) as AiSettings), own);
  const off = working?.provider === "off";
  /** Chrome can run its own model on this computer (here already, or one download away). */
  const canOwn = builtin !== undefined && builtin !== "unsupported" && builtin !== "unavailable";
  const choice = settings.provider === "off" ? (settings.ownModel && canOwn ? "own" : "off") : settings.provider;
  /** The tagging key saved here, if any (a local AI server's key never travels). */
  const savedKey = saved === undefined ? undefined : taggingKey(withGemini(JSON.parse(saved) as AiSettings));
  /** The saved choice, as every screen judges it (a provider synced without its key here is not "on"). */
  const here = { consent, builtin: builtin === undefined ? undefined : builtin !== "unavailable" && builtin !== "unsupported", ...(extra ? { extra } : {}) };
  const tagging = working ? taggingReadiness(working, here) : undefined;
  /** A key already here that could switch tagging on (the Gemini key from picture AI). */
  const offer = saved !== undefined ? taggingOffer(withGemini(JSON.parse(saved) as AiSettings)) : undefined;
  const form = (
    <>
      <label className="field">
        <span>Provider</span>
        <select
          value={choice}
          onChange={(e) => {
            const v = e.target.value;
            // "Off" switches off the browser's own model too; its own entry is "nothing chosen" with it wanted.
            if (v === "own" || v === "off") patch({ provider: "off", ownModel: v === "own" });
            else patch({ provider: v as AiSettings["provider"] });
          }}
        >
          <option value="off">Off</option>
          {canOwn && <option value="own">Chrome's own model, on this device</option>}
          <option value="anthropic">Anthropic (Claude)</option>
          <option value="openai-compatible">OpenRouter, OpenAI or another compatible server</option>
          <option value="gemini">Google Gemini (the Gemini key under AI)</option>
          {/* Only with the extras' connection: offered while it shows here, kept while it is chosen. */}
          {extraAi() && ((extra && !extra.gone) || savedProvider === "extra") && <option value="extra">{extraAi()!.words.option}</option>}
          {/* No longer offered; kept only for a browser that already uses it. */}
          {builtin !== "unsupported" && savedProvider === "chrome-builtin" && (
            <option value="chrome-builtin" disabled={builtin === "unavailable"}>
              Built into Chrome, on this computer
              {builtin === "unavailable" ? " (this computer can't run it)" : builtin && builtin !== "available" ? ` (${builtin})` : ""}
            </option>
          )}
        </select>
      </label>

      {settings.provider === "anthropic" && (
        <>
          <label className="field">
            <span>API key</span>
            <input
              type="password"
              autoComplete="off"
              value={settings.keys.anthropic}
              placeholder="sk-ant-…"
              onChange={(e) => patch({ keys: { ...settings.keys, anthropic: e.target.value } })}
            />
          </label>
          <label className="field">
            <span>Model</span>
            <select
              value={settings.anthropic.model}
              onChange={(e) => patch({ anthropic: { ...settings.anthropic, model: e.target.value } })}
            >
              {ANTHROPIC_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      {settings.provider === "openai-compatible" && (
        <>
          <label className="field">
            <span>Service</span>
            <select
              value={settings.openaiCompatible.preset}
              onChange={(e) => {
                const key = e.target.value as OpenAiPreset;
                const p = OPENAI_COMPATIBLE_PRESETS[key];
                patchOpenAi({ preset: key, ...(key === "custom" ? {} : { baseUrl: p.baseUrl, model: p.model }) });
              }}
            >
              {Object.entries(OPENAI_COMPATIBLE_PRESETS).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Base URL</span>
            <input type="text" value={settings.openaiCompatible.baseUrl} onChange={(e) => patchOpenAi({ baseUrl: e.target.value })} />
          </label>
          <label className="field">
            <span>API key{preset.needsKey ? "" : " (optional)"}</span>
            <input
              type="password"
              autoComplete="off"
              value={settings.keys.openai}
              onChange={(e) => patch({ keys: { ...settings.keys, openai: e.target.value } })}
            />
          </label>
          <label className="field">
            <span>Model (must accept images)</span>
            <input type="text" value={settings.openaiCompatible.model} onChange={(e) => patchOpenAi({ model: e.target.value })} />
          </label>
          <label className="field">
            <span>JSON output</span>
            <select
              value={settings.openaiCompatible.jsonMode}
              onChange={(e) => patchOpenAi({ jsonMode: e.target.value as AiSettings["openaiCompatible"]["jsonMode"] })}
            >
              <option value="schema">Strict schema (OpenAI, OpenRouter)</option>
              <option value="object">JSON mode</option>
              <option value="none">Prompt only (small local servers)</option>
            </select>
          </label>
        </>
      )}

      {settings.provider === "gemini" && (
        <>
          <p className="lead small">
            {geminiKey
              ? `Uses your Gemini key (····${geminiKey.slice(-4)}), the same one the picture tools use. Change it under AI.`
              : "Uses the Gemini key under AI, and this device has none yet. Add it there first."}
          </p>
          <label className="field">
            <span>Model (must accept images)</span>
            <input
              type="text"
              value={settings.gemini.model}
              placeholder={DEFAULT_GEMINI_TAGGING_MODEL}
              onChange={(e) => patch({ gemini: { model: e.target.value } })}
            />
          </label>
        </>
      )}

      {settings.provider === "extra" && extraAi() && <p className="lead small">{extraAi()!.words.about(extra)}</p>}

      {choice === "own" &&
        (ownReady(own) ? (
          <p className="lead">
            Free, and nothing leaves: it runs on this device and reads each new keep by itself. It is a small model, so tags are rougher and
            memes are recognised less often than with a key.
          </p>
        ) : (
          <OwnModelOffer />
        ))}

      {settings.provider === "chrome-builtin" && (
        <p className="lead">
          Free and private: runs on this computer. It is a small model, so tags are rougher and memes are recognised less
          often. Status: {builtin}.
        </p>
      )}

      {settings.provider !== "off" && (
        <label className="check">
          <input type="checkbox" checked={settings.autoEnrich} onChange={(e) => patch({ autoEnrich: e.target.checked })} />
          Tag new pictures automatically
        </label>
      )}

      <div className="actions">
        <button type="button" className="primary" onClick={() => void onSave()}>
          Apply
        </button>
        {settings.provider !== "off" && (
          <button type="button" disabled={status?.kind === "busy"} onClick={() => void onTest()}>
            {status?.kind === "busy" ? "Trying…" : "Try a sample"}
          </button>
        )}
        {pendingCount !== undefined && pendingCount > 0 && (
          <button type="button" onClick={() => void onEnrichAll()}>
            Tag {pendingCount} untagged item{pendingCount === 1 ? "" : "s"}
            {settings.provider === "extra"
              ? ((w) => (w ? ` (${w})` : ""))(extra?.share?.(pendingCount))
              : perItem !== undefined
                ? ` (about $${(perItem * pendingCount).toFixed(2)})`
                : ""}
          </button>
        )}
        <UnsavedMark dirty={dirty} />
      </div>
      {status.kind !== "idle" && (
        <div className={`status ${status.kind === "error" ? "error" : status.kind === "ok" ? "ok" : ""}`} role="status">
          {status.text}
        </div>
      )}
      <QueueProgress watch={queuedAt} />

      {settings.provider === "extra" && extraAi() ? (
        <p className="lead small">{extraAi()!.words.sends}</p>
      ) : settings.provider !== "off" && settings.provider !== "chrome-builtin" ? (
        <p className="lead small">
          With AI on, each item's image and up to a few hundred characters of the public comments around it are sent to the
          provider you chose, under their terms, straight from your browser: GonnaKeepThis is not in between. With AI off, nothing
          leaves your browser.
          {perItem !== undefined ? ` Estimated cost: about $${perItem.toFixed(4)} per item.` : ""}
        </p>
      ) : null}

    </>
  );

  return (
    <section className="card" id="ai" ref={sectionRef}>
      <h2>Tagging</h2>
      <p className="lead">
        A model looks at each kept item and the conversation it was posted in, and adds when-to-use-it tags, a description,
        the text in the image and a guess at the meme's name.{" "}
        {extra && extraAi() ? (
          <>
            {extraAi()!.words.lead}; {keyHome(travel, savedKey?.id)}.
          </>
        ) : (
          <>You bring your own key; {keyHome(travel, savedKey?.id)}.</>
        )}
      </p>
      {/* The registry's line; here the place it goes to is the form below. */}
      <Leaves {...(tagging?.state === "ready" ? { to: working?.provider === "extra" ? (extraAi()?.leavesTo ?? "the AI you pick below") : "the AI you pick below" } : {})}>
        {aiLeaves(tagging ?? { state: "off" }, working?.provider).text}
      </Leaves>
      {(tagging?.state === "needs-key" || tagging?.state === "needs-setup") && (
        <div className="not-here" role="status">
          <p>
            <b>{tagging.label}</b> is chosen,{" "}
            {tagging.state === "needs-key"
              ? `but its ${tagging.keyName} stayed on your other device, so nothing is tagged on this device yet.`
              : `but ${tagging.why}, so nothing is tagged on this device yet.`}
          </p>
          {tagging.state === "needs-key" && (
            <a className="gk-btn primary" href="#connect-ai">
              Add its key here
            </a>
          )}
          {tagging.state === "needs-setup" && tagging.allow && (
            <button
              type="button"
              className="gk-btn primary"
              onClick={() => {
                // Inside the click, before any await, or the browser refuses.
                const asked = requestAccess(tagging.allow!);
                void asked.then(async () => setConsent((await taggingHere(settings)).consent));
              }}
            >
              Allow it on this device
            </button>
          )}
        </div>
      )}
      {savedKey && <KeyShare id={savedKey.id} name={savedKey.name} value={savedKey.value} travel={travel} />}
      {offer && <TaggingOfferCard offer={offer} />}
      {off && offer ? null : off ? (
        <p className="start-row">
          <span className="gk-muted">Paste a key you have, with links to where to get one.</span>{" "}
          <a className="gk-btn primary" href="#connect-ai">
            Connect AI
          </a>
        </p>
      ) : (
        <p className="lead">
          Easiest: <a href="#connect-ai">Connect AI</a> step by step, with links to where the keys are. Below is
          everything, for local servers and other providers.
        </p>
      )}
      {off ? (
        <details className="by-hand">
          <summary>Advanced: pick a provider by hand</summary>
          {form}
        </details>
      ) : tagging?.state === "ready" ? (
        // Working: the summary above says what it is; the raw form is for changing it.
        <details className="by-hand">
          <summary>Change the provider, key or model by hand</summary>
          {form}
        </details>
      ) : (
        form
      )}
      {/* Outside the form, so it shows while the form is folded away. */}
      {usage && usage.items > 0 && (
        <p className="lead small">
          Tagged {usage.items} item{usage.items === 1 ? "" : "s"} since {formatDate(usage.since)}:{" "}
          {usage.inputTokens.toLocaleString()} input and {usage.outputTokens.toLocaleString()} output tokens
          {usage.costUsd > 0 ? `, about $${usage.costUsd.toFixed(2)}` : ""}.{" "}
          <button
            type="button"
            className="link"
            onClick={() => void resetUsage().then(async () => setUsage(await loadUsage()))}
          >
            Reset
          </button>
        </p>
      )}
      <SyncFooter items={saved === undefined ? [] : aiSyncRows(withGemini(JSON.parse(saved) as AiSettings))} />
    </section>
  );
}

/**
 * What the background queue is doing: how many items are still waiting and
 * which ones failed and why, so a bulk run never ends in silence. Polls while
 * work is pending; `watch` restarts it after new work is queued.
 */
function QueueProgress({ watch }: { watch: number }) {
  const [jobs, setJobs] = useState<EnrichStatusResponse["jobs"]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      const s = await platform()
        .messages.send<EnrichStatusResponse>({ type: "gonnakeepthis/enrich-status" } satisfies EnrichStatusRequest)
        .catch(() => undefined);
      if (stopped || !s) return;
      setJobs(s.jobs);
      if (s.jobs.some((j) => j.status === "queued" || j.status === "running")) timer = window.setTimeout(() => void tick(), 2000);
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [watch]);

  const failed = jobs.filter((j) => j.status === "failed");
  useEffect(() => {
    if (failed.length === 0) return;
    void getStorage()
      .listCaptures()
      .then((all) => setTitles(Object.fromEntries(all.map((c) => [c.id, c.context.postTitle || c.context.caption || c.source.community || c.id]))));
  }, [failed.length]);

  const waiting = jobs.filter((j) => j.status === "queued" || j.status === "running").length;
  if (waiting === 0 && failed.length === 0) return null;
  return (
    <div className={`status ${failed.length ? "error" : ""}`} role="status">
      {waiting > 0 && <p>Tagging in the background: {waiting} left.</p>}
      {failed.length > 0 && (
        <>
          <p>
            {failed.length} item{failed.length === 1 ? "" : "s"} could not be tagged. The Tag button above, or Ask AI on the item, tries again.
          </p>
          <ul>
            {failed.slice(0, 5).map((j) => (
              <li key={j.id}>
                {titles[j.id] ?? j.id}: {j.lastError ?? "unknown error"}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
