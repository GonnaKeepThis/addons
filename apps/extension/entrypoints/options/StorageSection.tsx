import { formatDateTime } from "../../ui/time";
import { StatusLine } from "./StatusLine";
import { useRemovedCount } from "../../ui/RecentlyRemoved";
import { manifestKey, unlockVault, WrongPassphraseError } from "@gonnakeepthis/sync";
import { corsRule, describeError, presetEndpoint, probeStore, type ProbeResult, S3_PRESETS } from "@gonnakeepthis/storage-s3";
import { useEffect, useRef, useState } from "react";
import { UnsavedMark, useUnsavedChanges } from "../../ui/components";
import { requestAccess as requestOriginAccess } from "../../lib/permissions";
import {
  buildPlainStore,
  isBucket,
  loadSettings,
  loadStatus,
  missingFields,
  originPattern,
  prefixOf,
  RemoteSettings,
  saveSettings,
  STATUS_KEY,
  statusTone,
  type SyncStatus,
} from "../../lib/remote-settings";
import { Leaves } from "../../ui/components";
import { findLink, joinHash } from "../../lib/device-link";
import { Slot } from "../../ui/Slot";

type Notice = { kind: "ok" | "error" | "info"; text: string; lines?: string[] };

/** Remote storage: an S3-compatible bucket the library syncs to. */
export function StorageSection() {
  const [settings, setSettings] = useState<RemoteSettings>();
  const [status, setStatus] = useState<SyncStatus>();
  const removed = useRemovedCount();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [saved, setSaved] = useState<string>();
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    void loadSettings().then((s) => {
      setSettings(s);
      setSaved(JSON.stringify(s));
    });
    void loadStatus().then(setStatus);
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === "local" && STATUS_KEY in changes) setStatus(changes[STATUS_KEY]?.newValue as SyncStatus | undefined);
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);

  const dirty = !!settings && saved !== undefined && (JSON.stringify(settings) !== saved || passphrase !== "");
  const canSave = !!settings && !busy && !(settings.enabled && missingFields(settings).length > 0);
  // Hooks run before the early return below.
  useUnsavedChanges(dirty, () => canSave && onSave(), sectionRef);

  if (!settings) return null;
  const set = (patch: Partial<RemoteSettings>) => setSettings({ ...settings, ...patch });
  const preset = S3_PRESETS.find((p) => p.id === settings.preset) ?? S3_PRESETS[0]!;
  const missing = missingFields(settings);

  // Syncing with a target the extras add: nothing to configure here; its page lives in the Sync sheet above.
  if (!isBucket(settings))
    return (
      <section className="card" id="sync" ref={sectionRef}>
        <h2>Sync</h2>
        <Slot
          name="sync.card"
          settings={settings}
          statusLine={
            status && (
              <StatusLine state={statusTone(status)} detail={status.detail}>
                Last sync, {formatDateTime(status.at)}: {status.message}
                {removed > 0 && (
                  <>
                    {" "}
                    <a href="#recently-removed">Recently removed ({removed})</a>
                  </>
                )}
              </StatusLine>
            )
          }
        />
      </section>
    );

  const choosePreset = (id: RemoteSettings["preset"]) => {
    const next = S3_PRESETS.find((p) => p.id === id)!;
    set({
      preset: id,
      region: next.defaultRegion,
      pathStyle: next.pathStyle,
      endpoint: presetEndpoint(next, { region: next.defaultRegion, account: "<account-id>" }),
    });
  };

  /**
   * permissions.request must run inside the click, before any await, or the
   * browser drops the user gesture and refuses.
   */
  const requestAccess = (): Promise<boolean> => requestOriginAccess([originPattern(settings)]);

  const withAccess = async (granted: Promise<boolean>, then: () => Promise<void>) => {
    setBusy(true);
    try {
      if (!(await granted)) {
        setNotice({ kind: "error", text: `Access to ${originPattern(settings)} was not granted, so the extension cannot reach the bucket.` });
        return;
      }
      await then();
    } catch (error) {
      setNotice({ kind: "error", text: describeError(error) });
    } finally {
      setBusy(false);
    }
  };

  const onTest = () =>
    void withAccess(requestAccess(), async () => {
      setNotice({ kind: "info", text: "Testing…" });
      const result: ProbeResult = await probeStore(buildPlainStore(settings), prefixOf(settings));
      setNotice({
        kind: result.ok ? "ok" : "error",
        text: result.ok ? "The bucket works." : `Test failed: ${result.error}`,
        lines: result.steps,
      });
    });

  const onSave = () =>
    void withAccess(settings.enabled ? requestAccess() : Promise.resolve(true), async () => {
      const next = await withKey(settings);
      if (!next) return;
      await saveSettings(next);
      setSettings(next);
      setSaved(JSON.stringify(next));
      setNotice({ kind: "ok", text: settings.enabled ? "Applied. The library will sync now and then periodically." : "Applied. Sync is off." });
      // The status line below follows the run; no need to hold the form.
      if (settings.enabled) void browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" });
    });

  /**
   * With encryption on, the typed passphrase unlocks the library (or creates
   * its key when the folder is empty) and only the resulting key is kept.
   */
  const withKey = async (s: RemoteSettings): Promise<RemoteSettings | undefined> => {
    if (!s.encrypt) return { ...s, masterKey: "" };
    if (!passphrase) {
      if (s.masterKey) return s;
      setNotice({ kind: "error", text: "Enter the library's passphrase (or choose one, for a new library)." });
      return undefined;
    }
    setNotice({ kind: "info", text: "Unlocking…" });
    try {
      const masterKey = await unlockVault(buildPlainStore(s), prefixOf(s), passphrase, { manifestKey: manifestKey(prefixOf(s)) });
      setPassphrase("");
      return { ...s, masterKey };
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof WrongPassphraseError ? error.message : describeError(error) });
      return undefined;
    }
  };

  const onSyncNow = () =>
    void withAccess(requestAccess(), async () => {
      const next = await withKey(settings);
      if (!next) return;
      await saveSettings(next);
      setSettings(next);
      setSaved(JSON.stringify(next));
      await browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" });
    });

  // Never synced here: the easy ways come first and the raw form folds away.
  const off = saved !== undefined && !(JSON.parse(saved) as RemoteSettings).enabled;
  const extensionOrigin = new URL(browser.runtime.getURL("/")).origin;

  const form = (
    <>
        <label className="check">
          <input type="checkbox" checked={settings.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          Sync the library with a bucket
        </label>

        <label className="field">
          <span>Provider</span>
          <select value={settings.preset} onChange={(e) => choosePreset(e.target.value as RemoteSettings["preset"])}>
            {S3_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <small>{preset.hint}</small>
        </label>
        <label className="field">
          <span>Endpoint</span>
          <input type="text" value={settings.endpoint} spellCheck={false} onChange={(e) => set({ endpoint: e.target.value })} />
        </label>
        <label className="field">
          <span>Region</span>
          <input type="text" value={settings.region} spellCheck={false} onChange={(e) => set({ region: e.target.value })} />
        </label>
        <label className="field">
          <span>Bucket</span>
          <input type="text" value={settings.bucket} spellCheck={false} onChange={(e) => set({ bucket: e.target.value })} />
        </label>
        <label className="field">
          <span>Folder in the bucket</span>
          <input type="text" value={settings.prefix} spellCheck={false} onChange={(e) => set({ prefix: e.target.value })} />
          <small>Everything goes under this prefix, so the bucket can hold other things too.</small>
        </label>
        <label className="field">
          <span>Access key ID</span>
          <input type="text" value={settings.accessKeyId} spellCheck={false} autoComplete="off" onChange={(e) => set({ accessKeyId: e.target.value })} />
        </label>
        <label className="field">
          <span>Secret access key</span>
          <input
            type="password"
            value={settings.secretAccessKey}
            autoComplete="off"
            onChange={(e) => set({ secretAccessKey: e.target.value })}
          />
          <small>Use a key limited to this one bucket.</small>
        </label>
        <label className="field">
          <span>Sync every (minutes)</span>
          <input
            type="number"
            min={0}
            max={1440}
            value={settings.autoSyncMinutes}
            onChange={(e) => set({ autoSyncMinutes: Math.max(0, Math.min(1440, Number(e.target.value) || 0)) })}
          />
          <small>0 means only when you press Sync now.</small>
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.pathStyle} onChange={(e) => set({ pathStyle: e.target.checked })} />
          Path-style URLs (endpoint/bucket/key). Turn off for virtual-hosted buckets (bucket.endpoint/key).
        </label>

        <label className="check">
          <input type="checkbox" checked={settings.encrypt} onChange={(e) => set({ encrypt: e.target.checked, masterKey: "" })} />
          Encrypt end to end with a passphrase
        </label>
        {settings.encrypt && (
          <label className="field">
            <span>Passphrase</span>
            <input type="password" value={passphrase} autoComplete="new-password" onChange={(e) => setPassphrase(e.target.value)} />
            <small>
              {settings.masterKey
                ? "Unlocked on this device. Type it again only to unlock a different library."
                : "Files, tags and notes are encrypted before they leave this device; the bucket sees only scrambled data. Other devices need the same passphrase. If you lose it, the copy in the bucket cannot be read by anyone, including you; the library on each device is unaffected. Encryption is set when a library is created: for an existing unencrypted one, use a new folder."}
            </small>
          </label>
        )}

        <div className="actions">
          <button type="button" className="primary" disabled={busy || (settings.enabled && missing.length > 0)} onClick={onSave}>
            Apply
          </button>
          <button type="button" disabled={busy || missing.length > 0} onClick={onTest}>
            Test connection
          </button>
          <button type="button" disabled={busy || !settings.enabled || missing.length > 0} onClick={onSyncNow}>
            Sync now
          </button>
          {!off && settings.enabled && (
            <a className="gk-btn" href="#link-browser">
              Link another device
            </a>
          )}
          <UnsavedMark dirty={dirty} />
        </div>
        {missing.length > 0 && (
          <p className="lead">
            Test and Sync need {missing.join(", ")} first. Or let <a href="#connect-sync">Connect a bucket</a> walk you
            through it and fill these in.
          </p>
        )}

        {notice && (
          <div className={`status ${notice.kind}`} role="status">
            {notice.text}
            {notice.lines && notice.lines.length > 0 && (
              <ul>
                {notice.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        )}
    </>
  );

  return (
    <section className="card" id="sync" ref={sectionRef}>
      <h2>Sync</h2>
      {off ? (
        <>
          <p className="lead">
            Your library always lives on this device. Sync keeps the same library on every device you use, encrypted
            before it leaves.
          </p>
          <Leaves>your whole library, while sync is off.</Leaves>
          <div className="sync-start">
            <label className="field">
              <span>Already syncing on another browser? Paste its link code</span>
              <textarea
                rows={2}
                placeholder="gkt-link:…"
                spellCheck={false}
                aria-label="Link code"
                onChange={(e) => {
                  const link = findLink(e.target.value);
                  if (link) {
                    e.target.value = "";
                    location.hash = joinHash(link);
                  }
                }}
              />
              <small>Make it on that device: Sync → Link another device.</small>
            </label>
            <p className="start-row">
              <span className="gk-muted">First browser to sync?</span>{" "}
              <a className="gk-btn primary" href="#connect-sync">
                Turn on sync
              </a>
            </p>
          </div>
          <details className="by-hand">
            <summary>Advanced: fill in a bucket by hand</summary>
            {form}
          </details>
        </>
      ) : (
        <>
          <p className="lead">
            Your library always lives on this device. Turn this on to keep a copy in your own S3-compatible bucket and
            sync it between devices. The keys stay on this device and requests go straight to your bucket.
          </p>
          {settings.enabled ? (
            <Leaves to="your own bucket">
              every picture you keep and your tags, {settings.encrypt ? "encrypted with your passphrase first" : "not encrypted"}, each time it syncs. Nobody else gets a copy.
            </Leaves>
          ) : (
            <Leaves>your whole library, while sync is off.</Leaves>
          )}
          {form}
        </>
      )}

      {status && (
        <StatusLine state={statusTone(status)} detail={status.detail}>
          Last sync, {formatDateTime(status.at)}: {status.message}
            {removed > 0 && (
              <>
                {" "}
                <a href="#recently-removed">Recently removed ({removed})</a>
              </>
            )}
        </StatusLine>
      )}

      <details>
        <summary>Access, CORS and what goes in the bucket</summary>
        <p>
          When you apply or test, the browser asks to let the extension reach <code>{safePattern(settings)}</code>. With
          that access granted, Chrome and Firefox let the extension call the bucket without CORS rules, so most setups
          need nothing else. If your browser or provider still blocks the requests (a "Failed to fetch" error), add
          this CORS rule to the bucket:
        </p>
        <pre>{JSON.stringify(corsRule(extensionOrigin), null, 2)}</pre>
        <p>
          The <code>ETag</code> header must be exposed: sync uses it so two browsers syncing at the same moment cannot
          overwrite each other. AWS (bucket permissions, CORS) and Cloudflare R2 (bucket settings, CORS policy) take
          this JSON as is; MinIO allows any origin by default; other providers have an equivalent setting.
        </p>
        <p>The bucket holds:</p>
        <ul>
          <li>
            <code>{prefixOf(settings)}manifest.json</code>: every item's tags, notes and context, plus a short record of
            deletions so they reach your other devices.
          </li>
          <li>
            <code>{prefixOf(settings)}files/&lt;sha256&gt;</code>: the images and videos, named by their content hash, so
            the same file is never stored twice.
          </li>
          <li>
            With encryption: <code>{prefixOf(settings)}keys.json</code>, the library key locked with your passphrase.
            Every other object is encrypted, and file names are scrambled too, so nobody can tell which pictures you
            keep. Sizes and the number of files still show.
          </li>
        </ul>
        <p>
          Edits merge field by field: tags added in one browser and removed in another both stick, and when the same
          field changed in both, the later edit wins. A browser that has not synced for 90 days may bring back items
          deleted meanwhile.
        </p>
      </details>
    </section>
  );
}

function safePattern(s: RemoteSettings): string {
  try {
    return originPattern(s);
  } catch {
    return "your endpoint";
  }
}
