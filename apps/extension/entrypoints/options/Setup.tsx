import { extras } from "#gk-extras";
import { StatusLine } from "./StatusLine";
import { platform } from "../../lib/platform";
import { stopBucketSync } from "../../lib/sync-exits";
import {
  ANTHROPIC_MODELS,
  type AiSettings,
  createProvider,
  estimateCostUsd,
  estimateItemTokens,
  INTENT_VOCABULARY,
  OPENAI_COMPATIBLE_PRESETS,
  providerOrigins,
  checkGeminiKey,
  EDIT_ORIGINS,
  type EditProviderId,
  keyedProviders,
} from "@gonnakeepthis/ai";
import {
  describeError,
  presetEndpoint,
  probeStore,
  S3_PRESETS,
} from "@gonnakeepthis/storage-s3";
import {
  isEncrypted,
  manifestKey,
  unlockVault,
  WrongPassphraseError,
} from "@gonnakeepthis/sync";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/icons";
import { backdropProps, useLayer } from "../../ui/layers";
import {
  aiWatch,
  loadAiSettings,
  setAiKey,
  updateAiSettings,
} from "../../lib/ai-settings";
import { type AiCard, aiCards, aiFeatures, aiLabel, cardDoes, cardSends, pictureAiName, pictureProviders, taggingCardOf, type Tagging, type TaggingOffer } from "../../lib/ai-features";
import { extraAi, extraAiName } from "../../lib/extra-ai";
import type { ExtraAiHere } from "../../lib/extras/types";
import { useExtraAi } from "../../ui/useExtraAi";
import { ReadsFrom } from "./ReadsFrom";
import { SampleEdit } from "./SampleEdit";
import {
  type AiKeyKind,
  TAGGING_KEYS,
  detectAiKey,
  explainAiError,
  extractAiKey,
  parseBucketKeys,
  r2Endpoint,
  type FoundBucketKeys,
} from "../../lib/credentials";
import {
  decodeLink,
  encodeLink,
  findLink,
  LinkError,
  type LinkedSettings,
  randomPhrase,
} from "../../lib/device-link";
import { noteSecrets } from "../../lib/devices";
import type {
  EnrichRequest,
  EnrichResponse,
} from "../../lib/messages";
import {
  connectOpenRouter,
  OPENROUTER_ORIGIN,
  type IdentityApi,
} from "../../lib/openrouter-oauth";
import { requestAccess } from "../../lib/permissions";
import {
  type BucketPreset,
  buildPlainStore,
  isBucket,
  originPattern,
  prefixOf,
  RemoteSettings,
  saveSettings as saveSyncSettings,
  statusTone,
  type SyncStatus,
} from "../../lib/remote-settings";
import { browserName } from "../../lib/browser-name";
import { type Check, Checks, NavRow } from "./sheet-parts";
import { Slot } from "../../ui/Slot";
import { Leaves } from "../../ui/components";
import { OwnModelOffer } from "../../ui/OwnModelOffer";
import { TaggingOfferCard } from "./TaggingOfferCard";
import { KeyRemove, KeyScope, KeyWhere, keyIdOf, useKeyTravel } from "./KeyScope";
import type { KeyTravel } from "../../lib/key-scope";
import { placeNewKey } from "../../lib/key-scope";
import { syncNow } from "../../lib/sync-now";

const FIRST_FIELD =
  'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled])';

export function Sheet({
  title,
  onClose,
  children,
  focusField = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Put the first field in focus (guided flows). Off for sheets that are mostly switches. */
  focusField?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useLayer(root, { onEscape: onClose });
  // Typing starts right away: the sheet's first field takes focus when it opens or moves to another step.
  useEffect(() => {
    let id = 0;
    let tries = 0;
    // A few tries: the sheet may still be sliding in or its step still rendering.
    const tick = () => {
      const sheet = root.current;
      if (!sheet) return;
      const active = document.activeElement;
      if (active && active !== sheet && sheet.contains(active)) return;
      const field = sheet.querySelector<HTMLElement>("[data-autofocus]") ?? (focusField ? sheet.querySelector<HTMLElement>(FIRST_FIELD) : null);
      field?.focus({ preventScroll: true });
      // The step may still be loading what it shows: keep looking a little while.
      if (document.activeElement !== field && ++tries < 30) id = window.setTimeout(tick, 16);
    };
    // Timers, not animation frames: frames pause while the browser shows a permission prompt.
    id = window.setTimeout(tick, 16);
    return () => window.clearTimeout(id);
  }, [title, focusField]);
  return (
    <div className="sheet-backdrop" {...backdropProps(onClose)}>
      <div
        ref={root}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header className="sheet-head">
          <h2>{title}</h2>
          <button
            type="button"
            className="gk-btn ghost icon"
            aria-label="Close"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

function Step({
  n,
  done,
  title,
  children,
}: {
  n: number;
  done?: boolean;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className={done ? "step done" : "step"}>
      <span className="step-n" aria-hidden="true">
        {done ? <Icon name="check" /> : n}
      </span>
      <div className="step-body">
        <b>{title}</b>
        {children}
      </div>
    </div>
  );
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="out" href={href} target="_blank" rel="noreferrer">
      {children} <Icon name="external" />
    </a>
  );
}

// ---- bucket ---------------------------------------------------------------------

type BucketKind = "r2" | "aws" | "b2" | "other";
const BUCKET_GUIDE: Record<
  BucketKind,
  {
    label: string;
    /** A line under the provider's name. No prices: those are the provider's to change. */
    free: string;
    bucket: [string, string];
    key: [string, string];
    keyHow: string;
  }
> = {
  r2: {
    label: "Cloudflare R2",
    free: "",
    bucket: [
      "Open R2 → Create bucket",
      "https://dash.cloudflare.com/?to=/:account/r2/new",
    ],
    key: [
      "Open R2 → API tokens",
      "https://dash.cloudflare.com/?to=/:account/r2/api-tokens",
    ],
    keyHow:
      "Create an API token with Object Read & Write, for that bucket only. Copy everything the next page shows and paste it here.",
  },
  aws: {
    label: "Amazon S3",
    free: "",
    bucket: [
      "Open S3 → Create bucket",
      "https://s3.console.aws.amazon.com/s3/bucket/create",
    ],
    key: ["Open IAM → Users", "https://console.aws.amazon.com/iam/home#/users"],
    keyHow:
      "Make a user that may only use this bucket, create an access key for it, and paste the key ID, the secret and the bucket's region or URL.",
  },
  b2: {
    label: "Backblaze B2",
    free: "",
    bucket: [
      "Open B2 → Buckets",
      "https://secure.backblaze.com/b2_buckets.htm",
    ],
    key: [
      "Open B2 → Application keys",
      "https://secure.backblaze.com/app_keys.htm",
    ],
    keyHow:
      "Add a key for that bucket only. Paste the box with keyID and applicationKey, and the bucket's Endpoint line from the Buckets page.",
  },
  other: {
    label: "Other",
    free: "MinIO, Wasabi, Hetzner, Scaleway, DigitalOcean Spaces…",
    bucket: ["", ""],
    key: ["", ""],
    keyHow:
      "Paste the access key ID, the secret and the S3 endpoint URL. Anything missing can be filled in under Advanced.",
  },
};

const kindOf = (preset: RemoteSettings["preset"]): BucketKind =>
  preset === "r2" || preset === "aws" || preset === "b2" ? (preset as BucketKind) : "other";

export function ConnectBucket({
  current,
  onDone,
  onDetails,
  onBack,
  backLabel = "← Other ways to sync",
  startJoining = false,
  code,
}: {
  backLabel?: string;
  current?: RemoteSettings;
  onDone: () => void;
  onDetails: () => void;
  onBack?: () => void;
  /** Open on "paste a link code" instead of the bucket form. */
  startJoining?: boolean;
  /** A link code already pasted elsewhere. */
  code?: string;
}) {
  const given = current ?? RemoteSettings.parse({});
  // Coming from another kind of target: start a bucket from scratch, keeping only the general choices.
  const base: RemoteSettings =
    !isBucket(given)
      ? { ...RemoteSettings.parse({}), autoSyncMinutes: given.autoSyncMinutes }
      : given;
  const [kind, setKind] = useState<BucketKind>(
    base.endpoint ? kindOf(base.preset) : "r2",
  );
  const [draft, setDraft] = useState<RemoteSettings>(() =>
    base.endpoint ? base : { ...base, encrypt: true },
  );
  const [pasted, setPasted] = useState("");
  const [found, setFound] = useState<FoundBucketKeys>({});
  const [account, setAccount] = useState("");
  const [passphrase, setPassphrase] = useState(() =>
    base.endpoint ? "" : randomPhrase(),
  );
  const [checks, setChecks] = useState<Check[]>([]);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(startJoining);
  // The passphrase is the only key to an encrypted library: nobody can reset it.
  const [phraseSaved, setPhraseSaved] = useState(false);
  const guide = BUCKET_GUIDE[kind];

  const set = (patch: Partial<RemoteSettings>) =>
    setDraft((d) => ({ ...d, ...patch }));
  const chooseKind = (k: BucketKind) => {
    setKind(k);
    const preset = S3_PRESETS.find(
      (p) => p.id === (k === "other" ? "custom" : k),
    )!;
    set({
      preset: preset.id,
      region: preset.defaultRegion,
      pathStyle: preset.pathStyle,
      endpoint: k === "r2" && account ? r2Endpoint(account) : "",
    });
  };
  const onPaste = (text: string) => {
    setPasted(text);
    const keys = parseBucketKeys(text);
    setFound(keys);
    if (keys.preset && kindOf(keys.preset) !== kind)
      setKind(kindOf(keys.preset));
    set({
      ...(keys.preset
        ? {
            preset: keys.preset,
            pathStyle:
              S3_PRESETS.find((p) => p.id === keys.preset)?.pathStyle ?? true,
          }
        : {}),
      ...(keys.accessKeyId ? { accessKeyId: keys.accessKeyId } : {}),
      ...(keys.secretAccessKey
        ? { secretAccessKey: keys.secretAccessKey }
        : {}),
      ...(keys.endpoint ? { endpoint: keys.endpoint } : {}),
      ...(keys.region ? { region: keys.region } : {}),
      ...(keys.bucket ? { bucket: keys.bucket } : {}),
    });
  };
  // R2 without a pasted endpoint: the account id is the long hex in the dashboard's address.
  useEffect(() => {
    if (kind === "r2" && account && !found.endpoint)
      set({ endpoint: r2Endpoint(account) });
  }, [account, kind, found.endpoint]);
  useEffect(() => {
    if (
      kind === "aws" &&
      !found.endpoint &&
      draft.region &&
      draft.region !== "auto"
    )
      set({
        endpoint: presetEndpoint(S3_PRESETS.find((p) => p.id === "aws")!, {
          region: draft.region,
        }),
      });
  }, [kind, draft.region, found.endpoint]);

  const missing = [
    !draft.accessKeyId && "access key",
    !draft.secretAccessKey && "secret",
    !/^https?:\/\/[^/<>]+$/.test(draft.endpoint) &&
      (kind === "r2"
        ? "the endpoint (paste the whole token page, or the account ID)"
        : "the endpoint URL"),
    !draft.bucket.trim() && "the bucket's name",
    draft.encrypt &&
      passphrase.length < 8 &&
      "a passphrase of 8 characters or more",
    draft.encrypt && !phraseSaved && "a tick that the passphrase is stored",
  ].filter(Boolean) as string[];

  const connect = (settings: RemoteSettings, phrase: string) => {
    let origin: string;
    try {
      origin = originPattern(settings);
    } catch {
      return setChecks([
        { label: "The endpoint is not a web address", state: "error" },
      ]);
    }
    // Inside the click: the browser asks for access to this one address.
    const granted = requestAccess([origin]);
    void (async () => {
      setBusy(true);
      const steps: Check[] = [
        {
          label: `Access to ${new URL(settings.endpoint).hostname}`,
          state: "busy",
        },
        { label: "Write, read and delete a test file", state: "todo" },
        {
          label: settings.encrypt
            ? "Unlock or create the library's key"
            : "Check what is in the bucket",
          state: "todo",
        },
        { label: "Start syncing", state: "todo" },
      ];
      const show = () => setChecks(steps.map((s) => ({ ...s })));
      const fail = (i: number, detail: string) => {
        steps[i] = { ...steps[i]!, state: "error", detail };
        show();
        setBusy(false);
      };
      show();
      if (!(await granted))
        return fail(
          0,
          "Not granted, so the extension cannot reach the bucket.",
        );
      steps[0]!.state = "ok";
      steps[1]!.state = "busy";
      show();
      const plain = buildPlainStore(settings);
      const prefix = prefixOf(settings);
      let guarded = true;
      try {
        const probe = await probeStore(plain, prefix);
        if (!probe.ok)
          return fail(
            1,
            probe.error ?? "The bucket did not answer as expected.",
          );
        guarded = probe.conditionalWrites;
      } catch (error) {
        return fail(1, describeError(error));
      }
      steps[1]!.state = "ok";
      // It works, but it can't refuse a write based on an old read: two browsers syncing at the
      // same moment could undo each other's last changes. Worth knowing before the second device.
      if (!guarded)
        steps[1]!.detail =
          "This storage can't tell when two browsers write at the same moment. With one browser that is fine; with more, one browser's latest changes can be undone by another's.";
      steps[2]!.state = "busy";
      show();
      let next = { ...settings, enabled: true };
      try {
        const encrypted = await isEncrypted(plain, prefix);
        const hasPlainLibrary =
          !encrypted && !!(await plain.head(manifestKey(prefix)));
        if (hasPlainLibrary && next.encrypt) {
          next = { ...next, encrypt: false, masterKey: "" };
          steps[2] = {
            label:
              "This bucket already holds an unencrypted library, so it stays unencrypted",
            state: "ok",
          };
        } else if (encrypted || next.encrypt) {
          if (!phrase)
            return fail(2, "This library is encrypted. Type its passphrase.");
          const masterKey = await unlockVault(plain, prefix, phrase, {
            manifestKey: manifestKey(prefix),
          });
          next = { ...next, encrypt: true, masterKey };
          await noteSecrets(next, { passphrase: phrase });
          steps[2] = {
            label: encrypted
              ? "Unlocked the library with your passphrase"
              : "Created the library's key from your passphrase",
            state: "ok",
          };
        } else steps[2]!.state = "ok";
      } catch (error) {
        return fail(
          2,
          error instanceof WrongPassphraseError
            ? "That passphrase does not open this library."
            : describeError(error),
        );
      }
      steps[3]!.state = "busy";
      show();
      await saveSyncSettings(next);
      void browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" });
      steps[3]!.state = "ok";
      show();
      setDraft(next);
      setBusy(false);
    })();
  };

  const done = checks.length > 0 && checks.every((c) => c.state === "ok");
  if (joining)
    return (
      <LinkJoin
        {...(code ? { code } : {})}
        onJoin={(s, phrase) => connect(s, phrase)}
        checks={checks}
        busy={busy}
        done={done}
        onDone={onDone}
        onBack={() => setJoining(false)}
      />
    );

  return (
    <div className="connect">
      {onBack && (
        <button type="button" className="linkish join" onClick={onBack}>
          {backLabel}
        </button>
      )}
      <p className="sheet-lead">
        Your library stays on this device. This keeps an encrypted copy in a
        bucket you own, and every device you link shows the same library. The
        keys never leave this device except to talk to your bucket.
      </p>
      <button
        type="button"
        className="linkish join"
        onClick={() => setJoining(true)}
      >
        Already syncing on another device? Paste its link code instead.
      </button>
      <div className="kinds" role="radiogroup" aria-label="Where">
        {(Object.keys(BUCKET_GUIDE) as BucketKind[]).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            className={kind === k ? "gk-chip on" : "gk-chip"}
            onClick={() => chooseKind(k)}
          >
            {BUCKET_GUIDE[k].label}
            {k === "r2" && <span className="count">recommended</span>}
          </button>
        ))}
      </div>
      {guide.free && <p className="gk-muted small">{guide.free}</p>}

      {kind !== "other" && (
        <Step n={1} title="Make a bucket" done={!!draft.bucket.trim()}>
          <p>
            Any name, for example <code>memes</code>. Then type it here.
          </p>
          <div className="row">
            <input
              type="text"
              aria-label="Bucket name"
              placeholder="Bucket name"
              value={draft.bucket}
              spellCheck={false}
              onChange={(e) => set({ bucket: e.target.value.trim() })}
            />
            <Out href={guide.bucket[1]}>{guide.bucket[0]}</Out>
          </div>
        </Step>
      )}
      <Step
        n={kind === "other" ? 1 : 2}
        title="Make a key and paste what you get"
        done={
          !!(
            draft.accessKeyId &&
            draft.secretAccessKey &&
            /^https?:\/\/[^/<>]+$/.test(draft.endpoint)
          )
        }
      >
        <p>
          {guide.keyHow}{" "}
          {kind !== "other" && <Out href={guide.key[1]}>{guide.key[0]}</Out>}
        </p>
        <textarea
          rows={4}
          aria-label="Paste the key details"
          placeholder="Paste here"
          value={pasted}
          spellCheck={false}
          onChange={(e) => onPaste(e.target.value)}
        />
        {(found.accessKeyId || found.secretAccessKey || found.endpoint) && (
          <dl className="found">
            {draft.accessKeyId && (
              <>
                <dt>Access key</dt>
                <dd>{mask(draft.accessKeyId)}</dd>
              </>
            )}
            {draft.secretAccessKey && (
              <>
                <dt>Secret</dt>
                <dd>•••• stays on this device</dd>
              </>
            )}
            {/^https?:\/\//.test(draft.endpoint) && (
              <>
                <dt>Endpoint</dt>
                <dd>{draft.endpoint.replace(/^https:\/\//, "")}</dd>
              </>
            )}
            {found.bucket && (
              <>
                <dt>Bucket</dt>
                <dd>{found.bucket}</dd>
              </>
            )}
          </dl>
        )}
        {kind === "r2" && draft.accessKeyId && !found.endpoint && (
          <label className="field inline">
            <span>Account ID</span>
            <input
              type="text"
              value={account}
              placeholder="the 32 characters after dash.cloudflare.com/"
              spellCheck={false}
              onChange={(e) =>
                setAccount(
                  e.target.value
                    .replace(/.*dash\.cloudflare\.com\//, "")
                    .split("/")[0]!
                    .trim(),
                )
              }
            />
          </label>
        )}
        {kind === "aws" && !found.region && draft.accessKeyId && (
          <label className="field inline">
            <span>Region</span>
            <input
              type="text"
              value={draft.region === "auto" ? "" : draft.region}
              placeholder="eu-central-1"
              spellCheck={false}
              onChange={(e) => set({ region: e.target.value.trim() })}
            />
          </label>
        )}
      </Step>
      <Step
        n={kind === "other" ? 2 : 3}
        title={draft.encrypt ? "Your passphrase" : "No encryption"}
        done={!draft.encrypt || (passphrase.length >= 8 && phraseSaved)}
      >
        {draft.encrypt ? (
          <>
            <p>
              Everything is encrypted with it before it leaves this device; the
              bucket only ever sees scrambled data. New library: keep the one
              suggested, or type your own, and put it in your password manager.
              Already syncing elsewhere: type the one you chose there.
            </p>
            <div className="row">
              <input
                type="text"
                aria-label="Passphrase"
                value={passphrase}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <button
                type="button"
                className="gk-btn small"
                onClick={() => void navigator.clipboard.writeText(passphrase)}
              >
                <Icon name="copy" /> Copy
              </button>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={phraseSaved}
                onChange={(e) => setPhraseSaved(e.target.checked)}
              />{" "}
              I put it in my password manager. Without it, nobody can open
              this library again, not even with a link code.
            </label>
          </>
        ) : (
          <p>
            Your provider can see the pictures. Turn encryption on under
            Advanced.
          </p>
        )}
      </Step>

      <details className="advanced">
        <summary>Advanced</summary>
        <label className="field inline">
          <span>Endpoint</span>
          <input
            type="text"
            value={draft.endpoint}
            spellCheck={false}
            onChange={(e) => set({ endpoint: e.target.value.trim() })}
          />
        </label>
        <label className="field inline">
          <span>Region</span>
          <input
            type="text"
            value={draft.region}
            spellCheck={false}
            onChange={(e) => set({ region: e.target.value.trim() })}
          />
        </label>
        <label className="field inline">
          <span>Bucket</span>
          <input
            type="text"
            value={draft.bucket}
            spellCheck={false}
            onChange={(e) => set({ bucket: e.target.value.trim() })}
          />
        </label>
        <label className="field inline">
          <span>Folder in the bucket</span>
          <input
            type="text"
            value={draft.prefix}
            spellCheck={false}
            onChange={(e) => set({ prefix: e.target.value })}
          />
        </label>
        <label className="field inline">
          <span>Access key ID</span>
          <input
            type="text"
            value={draft.accessKeyId}
            spellCheck={false}
            onChange={(e) => set({ accessKeyId: e.target.value.trim() })}
          />
        </label>
        <label className="field inline">
          <span>Secret</span>
          <input
            type="password"
            value={draft.secretAccessKey}
            autoComplete="off"
            onChange={(e) => set({ secretAccessKey: e.target.value.trim() })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.pathStyle}
            onChange={(e) => set({ pathStyle: e.target.checked })}
          />{" "}
          Bucket in the path (endpoint/bucket). Off for bucket.endpoint
          addresses.
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.encrypt}
            onChange={(e) => set({ encrypt: e.target.checked })}
          />{" "}
          Encrypt end to end
        </label>
        <button type="button" className="linkish" onClick={onDetails}>
          All sync settings
        </button>
      </details>

      <Checks checks={checks} />
      <div className="sheet-actions">
        {done ? (
          <button type="button" className="gk-btn primary" onClick={onDone}>
            <Icon name="check" /> Done
          </button>
        ) : (
          <button
            type="button"
            className="gk-btn primary"
            disabled={busy || missing.length > 0}
            onClick={() => connect(draft, passphrase)}
          >
            {busy ? "Connecting…" : "Connect"}
          </button>
        )}
        {!done && missing.length > 0 && (
          <span className="gk-muted small">
            Still needed: {missing.join(", ")}.
          </span>
        )}
        {done && (
          <span className="gk-muted small">
            The first sync runs now. On your other devices, use Link another device.
          </span>
        )}
      </div>
    </div>
  );
}

function LinkJoin(props: {
  code?: string;
  onJoin: (s: RemoteSettings, phrase: string) => void;
  checks: Check[];
  busy: boolean;
  done: boolean;
  onDone: () => void;
  onBack: () => void;
}) {
  const [code, setCode] = useState(props.code ?? "");

  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState<string>();
  const [from, setFrom] = useState<string>();
  const join = async () => {
    setError(undefined);
    try {
      const linked = await decodeLink(code, phrase);
      setFrom(linked.from);
      const { from: _from, ...rest } = linked;
      props.onJoin(
        RemoteSettings.parse({ ...rest, enabled: true }),
        linked.encrypt ? phrase : "",
      );
    } catch (e) {
      setError(e instanceof LinkError ? e.message : String(e));
    }
  };
  return (
    <div className="connect">
      <p className="sheet-lead">
        {props.code
          ? "Code pasted. Type the phrase and this device gets the same library."
          : "On the device that already syncs, open Sync from its sync line (popup or library), then “Link another device”, and copy the code it makes. Paste it here with the phrase."}
      </p>
      <Step n={1} title="Paste the link code" done={!!findLink(code)}>
        <textarea
          rows={3}
          aria-label="Link code"
          placeholder="gkt-link:…"
          value={code}
          spellCheck={false}
          onChange={(e) => setCode(e.target.value)}
        />
      </Step>
      <Step n={2} title="Type the phrase" done={phrase.length >= 4}>
        <p>Your library's passphrase, or the words shown next to the code.</p>
        <input
          type="text"
          aria-label="Phrase"
          // With the code already pasted, the phrase is the one thing left: the sheet focuses it.
          data-autofocus={props.code ? "" : undefined}
          value={phrase}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setPhrase(e.target.value)}
        />
      </Step>
      {error && <p className="error">{error}</p>}
      {from && <p className="gk-muted small">From {from}.</p>}
      <Checks checks={props.checks} />
      <div className="sheet-actions">
        {props.done ? (
          <button
            type="button"
            className="gk-btn primary"
            onClick={props.onDone}
          >
            <Icon name="check" /> Done
          </button>
        ) : (
          // decodeLink awaits before the access request, so the browser may ask once more on Connect.
          <button
            type="button"
            className="gk-btn primary"
            disabled={props.busy || !findLink(code) || phrase.length < 4}
            onClick={() => void join()}
          >
            {props.busy ? "Linking…" : "Link this device"}
          </button>
        )}
        <button type="button" className="linkish" onClick={props.onBack}>
          Set up a bucket by hand instead
        </button>
      </div>
    </div>
  );
}

export function LinkMaker({
  settings,
  onBack,
}: {
  settings: RemoteSettings;
  onBack: () => void;
}) {
  const [phrase, setPhrase] = useState(() =>
    settings.encrypt ? "" : randomPhrase(),
  );
  const [code, setCode] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"code" | "phrase">();

  const make = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!isBucket(settings)) throw new Error("This device doesn't sync with storage of your own, so there is no code to make here.");
      if (settings.encrypt) {
        // The phrase must be the library's passphrase, or the other browser could not open the library.
        const key = await unlockVault(
          buildPlainStore(settings),
          prefixOf(settings),
          phrase,
          { manifestKey: manifestKey(prefixOf(settings)) },
        );
        if (key !== settings.masterKey) throw new WrongPassphraseError();
      }
      const linked: LinkedSettings = {
        // A bucket preset: other targets made no code above.
        preset: settings.preset as BucketPreset,
        endpoint: settings.endpoint,
        region: settings.region,
        bucket: settings.bucket,
        prefix: settings.prefix,
        pathStyle: settings.pathStyle,
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
        autoSyncMinutes: settings.autoSyncMinutes,
        encrypt: settings.encrypt,
        from: browserName(),
      };
      setCode(await encodeLink(linked, phrase));
    } catch (e) {
      setError(
        e instanceof WrongPassphraseError
          ? "That is not this library's passphrase."
          : describeError(e),
      );
    } finally {
      setBusy(false);
    }
  };
  const copy = (what: "code" | "phrase", text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(undefined), 2000);
    });

  return (
    <div className="connect">
      <p className="sheet-lead">
        Synced to <b>{settings.bucket}</b> on {presetLabel(settings.preset)}
        {settings.encrypt ? ", encrypted" : ""}. To use the same library on
        another device, make a code here, then paste it on that device in
        Sync → “Paste a link code”, or straight into its library's command bar
        (Ctrl+K or ⌘K).
      </p>
      {!code ? (
        <>
          {settings.encrypt ? (
            <Step n={1} title="Type your library's passphrase">
              <p>
                The code is locked with it, so the other device needs only the
                code and the passphrase you already know.
              </p>
              <input
                type="password"
                aria-label="Passphrase"
                value={phrase}
                autoComplete="off"
                onChange={(e) => setPhrase(e.target.value)}
              />
            </Step>
          ) : (
            <p className="gk-muted small">
              The code will be locked with six random words, shown next to it.
            </p>
          )}
          {error && <p className="error">{error}</p>}
          <div className="sheet-actions">
            <button
              type="button"
              className="gk-btn primary"
              disabled={busy || (settings.encrypt && phrase.length < 1)}
              onClick={() => void make()}
            >
              {busy ? "Checking…" : "Make a link code"}
            </button>
          </div>
        </>
      ) : (
        <>
          <Leaves to="wherever you send the code">
            your bucket's address and keys, locked with{" "}
            {settings.encrypt ? "your passphrase" : "the words below"}. Anyone
            who has the code {settings.encrypt ? "and your passphrase" : "and the words"}{" "}
            can use your bucket, so send them apart and delete the message once
            the other device is linked.
          </Leaves>
          <Step n={1} done title="Send this code to yourself">
            <p>
              A note or a chat with yourself.{" "}
              {settings.encrypt
                ? "Its lock is only as strong as your passphrase."
                : "Without the words it opens nothing."}
            </p>
            <textarea
              rows={4}
              readOnly
              value={code}
              aria-label="Link code"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="gk-btn small"
              onClick={() => copy("code", code)}
            >
              <Icon name={copied === "code" ? "check" : "copy"} />{" "}
              {copied === "code" ? "Copied" : "Copy the code"}
            </button>
          </Step>
          <Step
            n={2}
            done
            title={
              settings.encrypt
                ? "On the other device, type your passphrase"
                : "Type these words there"
            }
          >
            {settings.encrypt ? (
              <p>The same one you use here.</p>
            ) : (
              <div className="row">
                <code className="phrase">{phrase}</code>
                <button
                  type="button"
                  className="gk-btn small"
                  onClick={() => copy("phrase", phrase)}
                >
                  <Icon name={copied === "phrase" ? "check" : "copy"} />{" "}
                  {copied === "phrase" ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </Step>
        </>
      )}
      <div className="sheet-actions quiet">
        <button type="button" className="linkish" onClick={onBack}>
          ← Your own storage
        </button>
      </div>
    </div>
  );
}

/** The Sync card on a browser that syncs with its own bucket: how it is doing, and what to do next. */
export function BucketManage({
  settings,
  status,
  onLink,
  onChange,
  choose,
  onStopped,
  onDetails,
}: {
  settings: RemoteSettings;
  status?: SyncStatus;
  onLink: () => void;
  onChange: () => void;
  /** Another way the extras offer (their "sync.bucket" slots). */
  choose: (way: string) => void;
  onStopped: () => void;
  onDetails: () => void;
}) {
  const [stopping, setStopping] = useState(false);
  const [forget, setForget] = useState(true);
  const [busy, setBusy] = useState(false);
  const stop = () => {
    setBusy(true);
    void stopBucketSync(forget).then(onStopped, () => setBusy(false));
  };
  return (
    <div className="connect">
      <Slot name="sync.bucket.top" status={status} choose={choose} />
      <p className="sheet-lead">
        Synced to <b>{settings.bucket}</b> on {presetLabel(settings.preset)}
        {settings.encrypt ? ", encrypted with your passphrase" : ", not encrypted"}
        {settings.autoSyncMinutes
          ? `, every ${settings.autoSyncMinutes} min and soon after each keep.`
          : ", when you press Sync now."}
      </p>
      <div className="sync-fact">
        {/* An older library that came back has its own card above (SyncSheet): not said twice. */}
        {status && !(status.state === "error" && status.older) && (
          <StatusLine as="p" state={statusTone(status)} detail={status.state === "running" ? undefined : status.detail}>
            {status.state === "running" ? "Syncing now…" : `${status.state === "error" ? "Tried" : "Last sync"} ${ago(status.at)}: ${status.message}`}
          </StatusLine>
        )}
        <button
          type="button"
          className="linkish"
          disabled={status?.state === "running"}
          onClick={() => syncNow(settings)}
        >
          Sync now
        </button>
      </div>
      <ul className="rows">
        <NavRow label="Link another device" onClick={onLink} />
        <NavRow label="Change storage" onClick={onChange} />
        <Slot name="sync.bucket.rows" status={status} choose={choose} />
        <NavRow label="All sync settings" onClick={onDetails} />
      </ul>
      <Leaves to="your own storage">
        every picture you keep and your tags,{" "}
        {settings.encrypt ? "encrypted with your passphrase first" : "not encrypted"}.
      </Leaves>
      <div className="sheet-actions exit">
        <button type="button" className="gk-btn" aria-expanded={stopping} onClick={() => setStopping(!stopping)}>
          Stop syncing here
        </button>
      </div>
      {stopping && (
        <div className="confirm-line">
          <b>Stop syncing on this device?</b>
          <dl className="stays">
            <dt>Stays</dt>
            <dd>Every picture on this device. The bucket, and your other devices, which keep syncing.</dd>
            <dt>Stops</dt>
            <dd>New keeps from here reach the bucket, and theirs reach here.</dd>
          </dl>
          <label className="check">
            <input type="checkbox" checked={forget} onChange={(e) => setForget(e.target.checked)} />
            <span>Also forget the bucket keys and passphrase on this device. To come back, paste a link code from another device.</span>
          </label>
          <span className="row">
            <button type="button" className="gk-btn small danger" disabled={busy} onClick={stop}>
              {busy ? "Stopping…" : "Stop syncing"}
            </button>
            <button type="button" className="gk-btn small" onClick={() => setStopping(false)}>
              Keep syncing
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

// ---- AI -------------------------------------------------------------------------

type AiWay = "key" | "openrouter";
const KEY_PAGES = {
  anthropic: {
    label: "Anthropic (Claude)",
    url: "https://console.anthropic.com/settings/keys",
    page: "Anthropic → API keys",
  },
  openrouter: {
    label: "OpenRouter",
    url: "https://openrouter.ai/settings/keys",
    page: "OpenRouter → Keys",
  },
  openai: {
    label: "OpenAI",
    url: "https://platform.openai.com/api-keys",
    page: "OpenAI → API keys",
  },
  gemini: {
    label: "Google Gemini",
    url: "https://aistudio.google.com/apikey",
    page: "Google AI Studio → API keys",
  },
} as const;

const PROVIDER_SHORT: Record<AiKeyKind, string> = { gemini: "Gemini", anthropic: "Anthropic", openrouter: "OpenRouter", openai: "OpenAI", fal: "fal" };
const isTaggingKey = (k: AiKeyKind | undefined) => !!k && TAGGING_KEYS.includes(k);

export function ConnectAi({
  current,
  tagging,
  offer,
  unread,
  onDone,
  onDetails,
}: {
  current: AiSettings;
  tagging: Tagging;
  offer: TaggingOffer | undefined;
  unread: number;
  onDone: () => void;
  onDetails: () => void;
}) {
  const [way, setWay] = useState<AiWay>("key");
  const [key, setKey] = useState("");
  /** Whose key it is, said by the user when the shape is not one we know. */
  const [owner, setOwner] = useState<AiKeyKind | undefined>();
  const guessed = detectAiKey(key);
  const kind = guessed ?? (key.trim().length >= 16 ? owner : undefined);
  const [anthropicModel, setAnthropicModel] = useState(current.anthropic.model);
  const [auto, setAuto] = useState(
    current.provider === "off" ? true : current.autoEnrich,
  );
  const [checks, setChecks] = useState<Check[]>([]);
  const [busy, setBusy] = useState(false);
  // Connected only when tagging can run here; a choice synced without its key is offered as "add its key here".
  const [connected, setConnected] = useState<AiSettings | undefined>(
    tagging.state === "ready" ? current : undefined,
  );
  const stuck = !connected && (tagging.state === "needs-key" || tagging.state === "needs-setup") ? tagging : undefined;
  // Its key arrived or the browser allowed it while the sheet is open.
  useEffect(() => {
    if (tagging.state === "ready" && !connected) setConnected(current);
    // The same connection stopped running here (it waits, or was stopped): said as it is now.
    if (tagging.state !== "ready" && connected && taggingCardOf(connected) === taggingCardOf(current)) setConnected(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagging.state]);
  const [queued, setQueued] = useState<number>();
  // Every key, as stored now: the tagging setup above may be an older copy.
  const [store, setStore] = useState<AiSettings>();
  useEffect(() => {
    void loadAiSettings().then(setStore);
    return platform().storage.watch(aiWatch(), () => void loadAiSettings().then(setStore));
  }, []);
  const [adding, setAdding] = useState(false);
  const travel = useKeyTravel();
  const [whereChoice, setWhereChoice] = useState<"all" | "here">();
  const where = whereChoice ?? (travel?.kind === "on" ? travel.preference : undefined) ?? "all";
  /** Where the key being connected goes: set by the Connect button pressed. */
  const placing = useRef<"all" | "here">("here");
  const place = async (id: string) => {
    if (travel?.kind === "on") await placeNewKey(id, placing.current);
  };
  /** The extras' AI connection, where it shows here (lib/extra-ai.ts). */
  const extra = useExtraAi();
  const cardsOf = extras.ai?.cards;
  const keyed = store ? pictureProviders(store, { extra }) : [];
  /** Keys of the person's own: what "Use first" and the sample choose between. */
  const ownKeyed = store ? keyedProviders(store) : [];

  const settingsFor = (
    k: string,
    provider: "anthropic" | "openrouter" | "openai",
  ): AiSettings =>
    provider === "anthropic"
      ? {
          ...current,
          provider: "anthropic",
          anthropic: { model: anthropicModel },
          keys: { ...current.keys, anthropic: k },
          autoEnrich: auto,
        }
      : {
          ...current,
          provider: "openai-compatible",
          openaiCompatible: {
            ...current.openaiCompatible,
            preset: provider,
            baseUrl: OPENAI_COMPATIBLE_PRESETS[provider].baseUrl,
            model: OPENAI_COMPATIBLE_PRESETS[provider].model,
          },
          keys: { ...current.keys, openai: k },
          autoEnrich: auto,
        };

  /** Access, one tiny test call, then save. `granted` was asked for inside the click. */
  const finish = async (
    next: AiSettings,
    granted: Promise<boolean>,
    who: "anthropic" | "openrouter" | "openai" | "other",
  ) => {
    const steps: Check[] = [
      {
        label: `Access to ${
          providerOrigins(next)
            .map((o) => new URL(o.replace("/*", "/")).hostname)
            .join(", ") || "the model"
        }`,
        state: "busy",
      },
      { label: "The key works (one small test call)", state: "todo" },
      { label: "Applied", state: "todo" },
    ];
    const show = () => setChecks(steps.map((s) => ({ ...s })));
    show();
    if (!(await granted)) {
      steps[0] = {
        ...steps[0]!,
        state: "error",
        detail: "Not granted, so the extension cannot reach the provider.",
      };
      show();
      return setBusy(false);
    }
    steps[0]!.state = "ok";
    steps[1]!.state = "busy";
    show();
    try {
      const provider = createProvider(next);
      if (!provider) throw new Error("Fill in the provider details first.");
      const { result } = await provider.enrich({
        frames: [],
        media: { mimeType: "image/png", animated: false },
        source: { site: "reddit", community: "ProgrammerHumor" },
        context: {
          postTitle: "My code compiled on the first try",
          parentText: "Did you run the tests though?",
          replies: ["the tests:"],
          score: 4200,
        },
        intentVocabulary: INTENT_VOCABULARY,
      });
      steps[1] = {
        ...steps[1]!,
        state: "ok",
        detail: result.intents.length
          ? `It answered: ${result.intents.slice(0, 2).join(", ")}`
          : undefined,
      };
    } catch (error) {
      steps[1] = {
        ...steps[1]!,
        state: "error",
        detail: explainAiError(
          error instanceof Error ? error.message : String(error),
          who,
        ),
      };
      show();
      return setBusy(false);
    }
    // Only this connection's own key is written: the others are kept as stored now.
    const keyName = who === "anthropic" ? "anthropic" : who === "other" ? undefined : "openai";
    await updateAiSettings((cur) => ({ ...next, keys: keyName ? { ...cur.keys, [keyName]: next.keys[keyName] } : cur.keys, pictures: cur.pictures }));
    if (who !== "other" && next.provider !== "chrome-builtin") await place(keyIdOf(who));
    steps[2]!.state = "ok";
    show();
    setConnected(next);
    setBusy(false);
  };

  const connectKey = (to: "all" | "here" = where) => {
    placing.current = to;
    const k = extractAiKey(key);
    const provider = detectAiKey(k) ?? owner;
    if (!provider)
      return setChecks([
        {
          label:
            "Say whose key this is first",
          state: "error",
          detail: "Other servers and local models are under All AI settings.",
        },
      ]);
    if (provider === "gemini" || provider === "fal") return connectPictureKey(k, provider);
    const next = settingsFor(k, provider);
    setBusy(true);
    void finish(next, requestAccess(providerOrigins(next)), provider);
  };
  /** A picture-editing key: access, a free check where the provider has one, then saved. */
  const connectPictureKey = (k: string, provider: "gemini" | "fal") => {
    setBusy(true);
    const granted = requestAccess([...EDIT_ORIGINS[provider]]); // inside the click
    void (async () => {
      const who = provider === "gemini" ? "Google" : "fal";
      const steps: Check[] = [
        { label: `Access to ${who}`, state: "busy" },
        { label: provider === "gemini" ? "The key works (a free check)" : "The key looks right (fal checks it on first use)", state: "todo" },
        { label: "Applied", state: "todo" },
      ];
      const show = () => setChecks(steps.map((x) => ({ ...x })));
      show();
      if (!(await granted)) {
        steps[0] = { ...steps[0]!, state: "error", detail: "Not granted, so the extension cannot reach the provider." };
        show();
        return setBusy(false);
      }
      steps[0]!.state = "ok";
      steps[1]!.state = "busy";
      show();
      if (provider === "gemini") {
        const r = await checkGeminiKey(k, "gemini-nano-banana-2.1");
        if (!r.ok) {
          steps[1] = { ...steps[1]!, state: "error", detail: r.reason };
          show();
          return setBusy(false);
        }
        steps[1] = { ...steps[1]!, state: "ok", detail: "Picture edits also need billing turned on for this key's project in Google AI Studio." };
      } else steps[1]!.state = "ok";
      setStore(await setAiKey(provider, k));
      await place(keyIdOf(provider));
      steps[2]!.state = "ok";
      show();
      setBusy(false);
    })();
  };
  const setPrefer = async (prefer: EditProviderId | "") => {
    setStore(await updateAiSettings((cur) => ({ ...cur, pictures: prefer && prefer !== "openai" ? { prefer } : {} })));
  };
  const connectOR = (to: "all" | "here" = where) => {
    placing.current = to;
    setBusy(true);
    const granted = requestAccess([OPENROUTER_ORIGIN]);
    void (async () => {
      setChecks([
        { label: "Sign in on OpenRouter and approve", state: "busy" },
      ]);
      if (!(await granted)) {
        setChecks([
          {
            label: "Access to openrouter.ai",
            state: "error",
            detail: "Not granted.",
          },
        ]);
        return setBusy(false);
      }
      try {
        const k = await connectOpenRouter(
          (browser as unknown as { identity?: IdentityApi }).identity,
        );
        await finish(
          settingsFor(k, "openrouter"),
          Promise.resolve(true),
          "openrouter",
        );
      } catch (error) {
        setChecks([
          {
            label: "Sign in on OpenRouter and approve",
            state: "error",
            detail: error instanceof Error ? error.message : String(error),
          },
        ]);
        setBusy(false);
      }
    })();
  };

  const readAll = async () => {
    const response: EnrichResponse = await browser.runtime.sendMessage({
      type: "gonnakeepthis/enrich",
      ids: "all-unenriched",
    } satisfies EnrichRequest);
    if (!response.ok) {
      readError[1](response.error);
      return;
    }
    setQueued(response.queued);
  };
  const turnOff = async () => {
    // Off means off: the browser's own model does not step in either, until the person asks for it again.
    await updateAiSettings((cur) => ({ ...cur, provider: "off", ownModel: false }));
    onDone();
  };

  const model = connected
    ? connected.provider === "anthropic"
      ? connected.anthropic.model
      : connected.provider === "gemini"
        ? connected.gemini.model
        : connected.openaiCompatible.model
    : kind === "anthropic" || way === "key"
      ? anthropicModel
      : OPENAI_COMPATIBLE_PRESETS.openrouter.model;
  // On the extras' connection the estimate is its own words (ExtraAiHere.share), never dollars.
  const onExtra = connected?.provider === "extra";
  const perItem = onExtra ? undefined : estimateCostUsd(model, estimateItemTokens());
  const forAll = perItem !== undefined && unread ? perItem * unread : undefined;
  const forAllShare = onExtra && unread ? extra?.share?.(unread) : undefined;
  const shareFor = onExtra ? (n: number) => extra?.share?.(n) : undefined;

  const taggingSettings = connected ?? current;
  const features = aiFeatures(
    connected ? { state: "ready", label: aiLabel(connected) } : tagging,
    keyed,
    store?.pictures.prefer,
    "Translator" in globalThis,
    taggingCardOf(taggingSettings),
    extra?.waitFact,
  );
  // The extras' connection offered where it could run and nothing tags yet (or it was stopped): its offer stands in for its card.
  const extraOffer = !connected && !stuck && extra?.offered && cardsOf?.Offer ? extra : undefined;
  /** Chosen on another device, not answered here: asked once, before anything goes. */
  const asking = !!extra?.asks && !!cardsOf?.Ask;
  const Ask = cardsOf?.Ask;
  const Offer = cardsOf?.Offer;
  const [ownKey, setOwnKey] = useState(false);
  const cards = store ? aiCards({ ...taggingSettings, keys: store.keys, pictures: store.pictures }, features, extra).filter((c) => !(extraOffer && c.id === "extra")) : [];
  const tagger = features.find((f) => f.id === "tagging" && f.who)?.who;
  const readError = useState<string>();

  /** Takes a key away. When the key leaves every device (or nothing syncs), the job it did there stops too, so no device is left asking for it. */
  const removeKey = async (card: AiCard, everywhere: boolean) => {
    const settingsTravel = travel?.kind !== "off";
    const stopsTagging = card.id === taggingCardOf(current) && (everywhere || !settingsTravel);
    const id = card.id === "gemini" || card.id === "fal" || card.id === "anthropic" ? card.id : "openai";
    setStore(
      await setAiKey(id, "", (s) => ({
        ...s,
        ...(stopsTagging ? { provider: "off" as const } : {}),
        // The picture tools' first choice goes with its key.
        pictures: s.pictures.prefer === (id === "openai" ? "openrouter" : id) ? {} : s.pictures,
      })),
    );
    if (card.id === tagger) setConnected(undefined);
  };

  if (cards.length && !checks.length && !adding) {
    return (
      <div className="connect">
        <FeatureLights features={features} />
        <div className="ai-rows">
          {cards.map((card) => (
            <AiCardRow
              key={card.id}
              card={card}
              travel={travel}
              autoEnrich={taggingSettings.autoEnrich}
              // The extras' connection chosen for tagging but waiting (used up, paused) still offers to turn tagging off.
              tags={card.id === tagger || (card.id === "extra" && current.provider === "extra")}
              stuck={stuck?.state === "needs-setup" && card.id === taggingCardOf(current) && card.id !== "extra" ? stuck : undefined}
              {...(card.id === "extra" && extra ? { extra } : {})}
              onAddKey={() => setAdding(true)}
              {...(card.id === "extra" ? { onStopped: () => setConnected(undefined) } : {})}
              onRemove={(everywhere) => removeKey(card, everywhere)}
              onDetails={onDetails}
              onTurnOff={() => void turnOff()}
            />
          ))}
          {store && ownKeyed.length > 0 && <SampleEdit settings={store} />}
          {keyed.length > 1 && (
            <label className="field ai-prefer">
              <span>Use first for picture tools</span>
              <select value={store?.pictures.prefer ?? ""} onChange={(e) => void setPrefer(e.target.value as EditProviderId | "")}>
                <option value="">The best model for each tool</option>
                {keyed.map((p) => (
                  <option key={p} value={p}>
                    {pictureAiName(p)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {/* Sources decide only what goes to an outside AI: the browser's own model reads every keep here. */}
        {connected && connected.provider !== "chrome-builtin" && <ReadsFrom perItem={perItem} {...(shareFor ? { shareFor } : {})} />}
        {connected && (unread > 0 || readError[0]) && (
          <div className="sheet-actions">
            {unread > 0 && queued === undefined && (
              <button type="button" className="gk-btn primary" onClick={() => void readAll()}>
                <Icon name="sparkle" /> Read the {unread} not read yet
                {forAllShare ? ` (${forAllShare})` : !onExtra && forAll !== undefined ? ` (about $${forAll.toFixed(2)})` : ""}
              </button>
            )}
            {readError[0] && <StatusLine state="error">{readError[0]}</StatusLine>}
            {queued !== undefined && <span className="ok-line">Queued {queued}. They are read in the background.</span>}
          </div>
        )}
        {stuck && !(stuck.state === "needs-setup" && cards.some((c) => c.id === taggingCardOf(current))) && (
          <NotHere tagging={stuck} canShare={travel?.kind === "on"} onAdd={() => setAdding(true)} onDetails={onDetails} />
        )}
        {asking && Ask && <Ask />}
        {extraOffer && !asking && Offer && <Offer here={extraOffer} onTaken={setConnected} />}
        {!connected && !stuck && !extraOffer && offer && <TaggingOfferCard offer={offer} onTaken={setConnected} />}
        {!connected && !stuck && !extraOffer && <OwnModelOffer />}
        <div className="sheet-actions">
          <button type="button" className="gk-btn" onClick={() => setAdding(true)}>
            <Icon name="plus" /> {cards.some((c) => c.keyId) ? "Add another key" : "Add a key"}
          </button>
        </div>
      </div>
    );
  }

  const done = checks.length > 0 && checks.every((c) => c.state === "ok");
  return (
    <div className="connect">
      {stuck && !checks.length && <NotHere tagging={stuck} canShare={travel?.kind === "on"} onDetails={onDetails} />}
      {asking && !checks.length && Ask && <Ask />}
      {extraOffer && !asking && !checks.length && !adding && Offer && <Offer here={extraOffer} onTaken={setConnected} />}
      {!stuck && !extraOffer && !checks.length && <OwnModelOffer />}
      {/* While the extras' connection is offered, a key of the person's own is one line, opened on demand: one default, not two equal choices. */}
      {extraOffer && !checks.length && !adding && !ownKey ? (
        <>
          {/* Tagging is what the offer above switches on: said so, not "needs a key". */}
          <FeatureLights features={features.map((f) => (f.id === "tagging" && !f.on ? { ...f, by: `${extraAiName()}, above, or a key of your own` } : f))} />
          <div className="sheet-actions">
            <button type="button" className="linkish" onClick={() => setOwnKey(true)}>
              Or use a key of your own
            </button>
          </div>
        </>
      ) : (
      <>
      <p className="sheet-lead">
        {extraOffer ? "Or paste" : "Paste"} a key from any AI you have an account with. Each one switches on
        what it can do: tagging what you keep, and the picture tools in Make.
        You pay the provider directly, and the key is sent only to it.
      </p>
      <div className="kinds" role="radiogroup" aria-label="How">
        <button
          type="button"
          role="radio"
          aria-checked={way === "key"}
          className={way === "key" ? "gk-chip on" : "gk-chip"}
          onClick={() => setWay("key")}
        >
          Paste an API key
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={way === "openrouter"}
          className={way === "openrouter" ? "gk-chip on" : "gk-chip"}
          onClick={() => setWay("openrouter")}
        >
          Sign in with OpenRouter
        </button>
      </div>

      {way === "key" && (
        <>
          <Step n={1} title="Get a key" done={!!kind}>
            <p>
              Any one of these. Add a few dollars of credit there; a key with no
              credit is refused.{" "}
              {Object.values(KEY_PAGES).map((p) => (
                <Out key={p.url} href={p.url}>
                  {p.page}
                </Out>
              ))}
            </p>
          </Step>
          <Step n={2} title="Paste it" done={!!kind}>
            <input
              type="password"
              aria-label="API key"
              placeholder="Paste a key"
              value={key}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setKey(extractAiKey(e.target.value))}
            />
            {key && !guessed && (
              <div className="key-owner">
                <p className="gk-muted small">
                  {key.trim().length < 16 ? "That looks too short for a key." : "Whose key is this?"}
                </p>
                {key.trim().length >= 16 && (
                  <div className="chips" role="radiogroup" aria-label="Whose key">
                    {(Object.keys(KEY_PAGES) as AiKeyKind[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        role="radio"
                        aria-checked={owner === p}
                        className={owner === p ? "gk-chip on" : "gk-chip"}
                        onClick={() => setOwner(p)}
                      >
                        {PROVIDER_SHORT[p]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {key && kind && (
              <p className="ok-line">
                {`${KEY_PAGES[kind as keyof typeof KEY_PAGES]?.label ?? PROVIDER_SHORT[kind]} key: ${isTaggingKey(kind) ? "tags what you keep" : "picture tools in Make"}`}
                {!guessed && " (checked with them when you connect)"}
              </p>
            )}
          </Step>
          {kind === "anthropic" && (
            <Step n={3} title="Pick the model">
              <select
                aria-label="Model"
                value={anthropicModel}
                onChange={(e) => setAnthropicModel(e.target.value)}
              >
                {ANTHROPIC_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Step>
          )}
        </>
      )}
      {way === "openrouter" && (
        <p>
          Opens OpenRouter to sign in (or make an account) and approve
          GonnaKeepThis. It makes a key for this device by itself; nothing to
          copy. OpenRouter then bills that account for what is read.
        </p>
      )}

      {(way !== "key" || !kind || isTaggingKey(kind)) && (
        <label className="check">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => setAuto(e.target.checked)}
          />{" "}
          Read new pictures as I keep them
        </label>
      )}
      {travel?.kind === "on" && !travel.preference && !done && (
        <p className="key-where gk-muted small">
          <b>Your other devices can use it too.</b> It travels end-to-end encrypted with your library: the sync service can't read it, and
          it is sent only to its provider. Your answer becomes the default for the next key.
        </p>
      )}
      {!done && <KeyWhere travel={travel} where={where} onWhere={setWhereChoice} />}
      <Checks checks={checks} />
      <div className="sheet-actions">
        {done ? (
          <button
            type="button"
            className="gk-btn primary"
            onClick={() => {
              setChecks([]);
              setAdding(false);
              setKey("");
            }}
          >
            <Icon name="check" /> Next
          </button>
        ) : travel?.kind === "on" && !travel.preference ? (
          // The first key: the explicit yes is the button itself.
          <>
            <button
              type="button"
              className="gk-btn primary"
              disabled={busy || (way === "key" && !kind)}
              onClick={() => (way === "key" ? connectKey("all") : connectOR("all"))}
            >
              {busy ? "Checking…" : "Connect on all my devices"}
            </button>
            <button
              type="button"
              className="gk-btn"
              disabled={busy || (way === "key" && !kind)}
              onClick={() => (way === "key" ? connectKey("here") : connectOR("here"))}
            >
              Only this device
            </button>
          </>
        ) : way === "key" ? (
          <button
            type="button"
            className="gk-btn primary"
            disabled={busy || !kind}
            onClick={() => connectKey()}
          >
            {busy ? "Checking…" : "Connect"}
          </button>
        ) : (
          <button
            type="button"
            className="gk-btn primary"
            disabled={busy}
            onClick={() => connectOR()}
          >
            {busy ? "Waiting for OpenRouter…" : "Sign in with OpenRouter"}
          </button>
        )}
        <button type="button" className="linkish" onClick={onDetails}>
          Local server, other providers and models
        </button>
      </div>
      </>
      )}
    </div>
  );
}

/**
 * One AI connection, the same card whichever job it was first connected for:
 * who it is, its key and where that key lives, what it does now, what is sent
 * to it, and its own actions (the one that tags carries tagging's settings).
 */
function AiCardRow({
  card,
  travel,
  autoEnrich,
  tags,
  stuck,
  extra,
  onAddKey,
  onRemove,
  onDetails,
  onTurnOff,
  onStopped,
}: {
  card: AiCard;
  travel: KeyTravel | undefined;
  autoEnrich: boolean;
  tags: boolean;
  /** Chosen for tagging, but this device can't reach it yet: said, with its fix, on its own card. */
  stuck?: Extract<Tagging, { state: "needs-setup" }> | undefined;
  /** The extras' connection, on its own card: how much is left, or why it waits. */
  extra?: ExtraAiHere | undefined;
  onAddKey?: () => void;
  onRemove: (everywhere: boolean) => Promise<void>;
  onDetails: () => void;
  onTurnOff: () => void;
  /** The extras' connection: stopping it went through. */
  onStopped?: () => void;
}) {
  const does = cardDoes(card);
  const sends = cardSends(card, autoEnrich);
  const Meter = extras.ai?.cards?.Meter;
  const Actions = extras.ai?.cards?.Actions;
  return (
    <div className="ai-row" data-card={card.id}>
      <div className="ai-row-head">
        <span className="ai-row-who">
          <b>{card.name}</b>
          {card.model && <span className="ai-row-fact">{card.model}</span>}
          <span className="ai-row-fact">{card.fact}</span>
        </span>
        {card.keyId && <KeyScope id={card.keyId} travel={travel} />}
      </div>
      {stuck ? (
        <div className="ai-row-stuck" role="status">
          <p>Chosen for tagging, but {stuck.why}, so nothing is read on this device yet.</p>
          {stuck.allow ? (
            <button type="button" className="gk-btn primary" onClick={() => void requestAccess(stuck.allow!)}>
              Allow it on this device
            </button>
          ) : null}
        </div>
      ) : (
        (!extra || extra.runs) && <p className="ai-row-does">{does || "Not doing anything right now."}</p>
      )}
      {/* The sheet's own "Add a key" sits right below: one button for it, not two. */}
      {extra && Meter && <Meter here={extra} {...(tags ? { onTurnOff } : {})} />}
      {sends &&
        !extra?.gone &&
        (card.to ? (
          <Leaves to={card.to}>
            {sends}.{card.id === "extra" && extraAi()?.keeps ? ` ${extraAi()!.keeps}` : ""}
          </Leaves>
        ) : (
          <Leaves>everything it reads.</Leaves>
        ))}
      <div className="ai-row-actions">
        {(tags || stuck || (card.canTag && !does && card.id !== "gemini")) && (
          <button type="button" className="linkish" onClick={onDetails}>
            Tagging settings
          </button>
        )}
        {(tags || stuck) && !extra?.gone && (
          <button type="button" className="linkish danger" onClick={onTurnOff}>
            Turn tagging off
          </button>
        )}
        {card.id === "extra" && extra && Actions && <Actions here={extra} onStopped={() => onStopped?.()} />}
        {card.keyId && <KeyRemove id={card.keyId} travel={travel} onRemove={onRemove} />}
      </div>
    </div>
  );
}

/** What the connections switch on, and what would switch on the rest. */
/**
 * A synced choice that can't work on this device: what is missing and the one
 * thing that fixes it (paste the key here, or let it travel from the device
 * that has it).
 */
function NotHere({ tagging, canShare, onAdd, onDetails }: { tagging: Extract<Tagging, { state: "needs-key" | "needs-setup" }>; canShare: boolean; onAdd?: () => void; onDetails: () => void }) {
  const Absent = extras.ai?.cards?.Absent;
  // The extras' connection is not on this device yet: what to do is theirs to say; nothing is lost.
  if (tagging.state === "needs-setup" && tagging.absent && Absent) return <Absent />;
  return (
    <div className="not-here" role="status">
      <p>
        <b>Tagging with {tagging.label}</b> is chosen,{" "}
        {tagging.state === "needs-key" ? (
          <>but its {tagging.keyName} stayed on your other device, so nothing is read on this device yet.</>
        ) : (
          <>but {tagging.why}, so nothing is read on this device yet.</>
        )}
      </p>
      {tagging.state === "needs-key" ? (
        <>
          {onAdd ? (
            <button type="button" className="gk-btn primary" onClick={onAdd}>
              Paste its key here
            </button>
          ) : (
            <p className="gk-muted small">Paste it below.</p>
          )}
          {canShare && (
            <p className="gk-muted small">Or, on the device that has it: Control Center, AI, that key's card, Use it on all my devices. It arrives here with the next sync.</p>
          )}
        </>
      ) : tagging.allow ? (
        <button type="button" className="gk-btn primary" onClick={() => void requestAccess(tagging.allow!)}>
          Allow it on this device
        </button>
      ) : (
        <button type="button" className="gk-btn primary" onClick={onDetails}>
          Open tagging settings
        </button>
      )}
    </div>
  );
}

function FeatureLights({ features }: { features: ReturnType<typeof aiFeatures> }) {
  return (
    <ul className="ai-lights" aria-label="What AI switches on">
      {features.map((f) => (
        <li key={f.id} className={f.on ? "on" : "off"}>
          {f.on ? <Icon name="check" /> : <span className="ai-dot" aria-hidden="true" />}
          <span>{f.label}</span>
          <small>{f.by}</small>
        </li>
      ))}
    </ul>
  );
}

// ---- helpers --------------------------------------------------------------------

const PRESET_LABEL: Record<BucketPreset, string> = {
  r2: "Cloudflare R2",
  aws: "Amazon S3",
  b2: "Backblaze B2",
  minio: "MinIO",
  custom: "your S3 server",
};

function presetLabel(preset: RemoteSettings["preset"]): string {
  return PRESET_LABEL[preset as BucketPreset] ?? "your S3 server";
}


function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const mask = (s: string) =>
  s.length > 8 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;


