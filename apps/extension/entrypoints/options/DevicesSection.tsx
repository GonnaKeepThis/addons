import { platform, updateValue } from "../../lib/platform";
import { useShelvesShown } from "../../ui/useShown";
import { isParked } from "../../lib/parked";
import { DeviceRemovedError } from "@gonnakeepthis/sync";
import { useEffect, useState } from "react";
import { Menu } from "../../ui/components";
import type { DeviceAction, DeviceFacts } from "../../lib/extras/types";
import {
  type DeviceRow,
  heldSecrets,
  listDevices,
  LOCKOUT_KEY,
  type Lockout,
  lockoutItems,
  REMOVED_KEY,
  removeDevice,
  renameDeviceTo,
  tickReplaced,
} from "../../lib/devices";
import { changeSettings, isBucket, loadSettings, loadStatus, type RemoteSettings, SETTINGS_KEY, targetOf } from "../../lib/remote-settings";
import { explain, type Problem } from "../../lib/problem";
import { browserSettingsEnv } from "../../lib/settings-sync-env";
import { Sheet } from "./Setup";
import { StatusLine } from "./StatusLine";

const DAY = 864e5;
const OS_NAME: Record<string, string> = { mac: "Mac", win: "Windows", linux: "Linux", cros: "ChromeOS", android: "Android" };
const BROWSER_NAME: Record<string, string> = { firefox: "Firefox", chrome: "Chrome", edge: "Edge", opera: "Opera" };

function ago(iso: string, now = Date.now()): string {
  const ms = now - Date.parse(iso);
  if (ms < 90_000) return "just now";
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min ago`;
  if (ms < DAY) return `${Math.round(ms / 3_600_000)} h ago`;
  if (ms < 2 * DAY) return "yesterday";
  return `${Math.round(ms / DAY)} days ago`;
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });


/** What settings sync carries to every device, without the parked features (lib/parked.ts). */
const travels = (shelves: boolean) => [
  isParked("keepLink") ? undefined : "Keeping",
  "Keep buttons",
  "sites you turned on",
  isParked("suggestions") ? undefined : "suggestions",
  "AI choices",
  shelves ? "the picker's library per site" : undefined,
  "hints you've seen",
]
  .filter(Boolean)
  .join(", ")
  .replace(/^./, (c) => c.toUpperCase()) + ".";
/** `fact`: what the sync target says about the device; none on a bucket, or when it couldn't be read. */
function meta(row: DeviceRow, fact?: string): string {
  const r = row.record;
  const signed = row.removed ? "" : (fact ?? "");
  if (!r) return row.removed ? "Removed" : ["Joined, hasn't synced since", signed].filter(Boolean).join(" · ");
  const what = [BROWSER_NAME[r.browser ?? ""] ?? "Browser", r.os && OS_NAME[r.os] ? `on ${OS_NAME[r.os]}` : ""].filter(Boolean).join(" ");
  if (row.removed) return `${what} · removed, last synced ${shortDate(r.lastSync)}`;
  // With such a fact the name already says the browser, unless a person renamed it.
  if (signed) return [row.renamed ? what : "", `synced ${ago(r.lastSync)}`, signed].filter(Boolean).join(" · ");
  return `${what} · synced ${ago(r.lastSync)} · added ${shortDate(r.firstSeen)}`;
}

/** Sync sheet › Devices (and the stacked Settings page): every device syncing this library; rename, remove a lost one. */
export function DevicesSection({ embedded = false }: { embedded?: boolean } = {}) {
  const shelvesHere = useShelvesShown();
  // Inside the Sync sheet the tab names it, so no card, heading or page anchor.
  const frame = embedded ? { className: "in-sheet devices-tab" } : { className: "card", id: "devices" };
  const [settings, setSettings] = useState<RemoteSettings>();
  const [rows, setRows] = useState<DeviceRow[]>();
  /** What the sync target adds to the list; undefined on a bucket, or when it couldn't be read (the list still shows). */
  const [facts, setFacts] = useState<DeviceFacts>();
  const [error, setError] = useState<Problem>();
  /** The list was read, but this device couldn't update it (read-only for now). */
  const [stale, setStale] = useState<Problem>();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [removing, setRemoving] = useState<DeviceRow>();
  const [lockout, setLockout] = useState<Lockout>();
  const [removed, setRemoved] = useState<{ at: string }>();

  const refresh = async () => {
    const s = await loadSettings();
    setSettings(s);
    const got = await browser.storage.local.get([LOCKOUT_KEY, REMOVED_KEY]);
    setRemoved(got[REMOVED_KEY] as { at: string } | undefined);
    let l = got[LOCKOUT_KEY] as Lockout | undefined;
    if (l) {
      const holds = await heldSecrets(await browserSettingsEnv());
      l = await updateValue(LOCKOUT_KEY, (stored) => {
        if (!stored) return stored;
        const ticked = tickReplaced(stored as Lockout, holds);
        return JSON.stringify(ticked) !== JSON.stringify(stored) ? ticked : stored;
      }) as Lockout | undefined;
    }
    setLockout(l);
    if (!s.enabled) return setRows(undefined);
    try {
      const [listed, extra] = await Promise.all([listDevices(s), targetOf(s).devices?.read(s).catch(() => undefined)]);
      setRows(listed.rows);
      setFacts(extra?.(listed.rows));
      setStale(listed.problem ? explain(listed.problem) : undefined);
      setError(undefined);
    } catch (e) {
      if (e instanceof DeviceRemovedError) return;
      const problem = explain(e);
      // The sync line above already says it: don't say it twice on one page.
      const status = await loadStatus();
      setError(status?.state === "error" && status.message === problem.message ? { message: "Your devices show up here again once sync works." } : problem);
    }
  };

  useEffect(() => {
    void refresh();
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && (SETTINGS_KEY in changes || LOCKOUT_KEY in changes || REMOVED_KEY in changes)) void refresh();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);

  if (removed && !settings?.enabled)
    return (
      <section {...frame}>
        {embedded ? <h3>This device was removed</h3> : <h2>This device was removed</h2>}
        <p className="lead">
          Another of your devices removed this one from your library on {shortDate(removed.at)}. Its copy of the library and its keys were
          erased here.
        </p>
        <div className="row-actions">
          <a className="gk-btn primary" href="#connect-sync" onClick={() => void platform().storage.remove(REMOVED_KEY)}>
            Set up sync again
          </a>
          <button type="button" className="gk-btn ghost" onClick={() => void platform().storage.remove(REMOVED_KEY)}>
            Keep using it without sync
          </button>
        </div>
      </section>
    );
  if (!settings?.enabled || (!rows && !error)) return null;

  const save = async () => {
    if (!renaming) return;
    const row = rows?.find((r) => r.id === renaming.id);
    const name = renaming.name.trim();
    await renameDeviceTo(settings, renaming.id, !name || name === row?.record?.inferredName ? null : name);
    setRenaming(undefined);
    await refresh();
  };
  const openItems = lockout?.items.filter((i) => !i.done) ?? [];
  const act = async (action: DeviceAction) => {
    try {
      await action.run();
    } catch (e) {
      setError(explain(e));
    }
    await refresh();
  };
  const removedSays = targetOf(settings).devices?.removed;

  return (
    <section {...frame}>
      {!embedded && <h2>Your devices</h2>}
      <p className="lead">Everything that syncs this library. Names are guessed from the browser and computer; change them as you like.</p>
      {error && (
        <StatusLine state="error" detail={error.detail}>
          {error.message}
        </StatusLine>
      )}
      {!error && stale && (
        <StatusLine detail={stale.detail}>
          This device couldn't update the list just now, so it may be missing a device or two. Your library syncs as usual; the next sync tries again.
        </StatusLine>
      )}

      <label className="gk-switch travel-switch">
        <input
          type="checkbox"
          checked={settings.settingsSync}
          onChange={(e) => {
            const on = e.target.checked;
            // Refused over settings another build made: the switch stays as stored.
            changeSettings((current) => ({ ...current, settingsSync: on })).catch(() => undefined);
          }}
        />
        <span>
          <b>Bring my settings along</b>
          <small>Your choices here show up on your other devices too. Only what you changed travels; a new device never overwrites them with its defaults.</small>
        </span>
      </label>
      {settings.settingsSync && (
        <details className="travels">
          <summary>What travels, and where</summary>
          <div className="travel-kinds">
            <div>
              <h4>All your devices</h4>
              <p>{travels(shelvesHere)}</p>
            </div>
            <div>
              <h4>Same browser, same kind of computer</h4>
              <p>Shortcuts: Firefox on a Mac shares with Firefox on a Mac, Chrome on Windows or Linux with Chrome on Windows or Linux, because the keys differ.</p>
            </div>
            <div>
              <h4>Keys, only end-to-end encrypted</h4>
              <p>
                {settings.encrypt
                  ? "AI keys travel locked with your library's key, and only once you say so for each key."
                  : "Your library isn't end-to-end encrypted, so keys stay on each device."}
              </p>
            </div>
            <div>
              <h4>Stays with each device</h4>
              <p>Sync settings, the folder, {isParked("diary") ? "" : "the usage diary, "}what the browser allowed, a local AI server, the Keep-buttons shortcut.</p>
            </div>
          </div>
        </details>
      )}

      {lockout && (
        <div className="lockout">
          <h4>{openItems.length ? `Finish locking out ${lockout.deviceName}` : `${lockout.deviceName} is locked out`}</h4>
          <ul className="todo">
            <li className="done">
              <span className="box">✓</span>
              {settings.encrypt ? "New library key made" : "Removed from the list"}
              {removedSays ? `, ${removedSays.done}` : ""}
            </li>
            {lockout.items.map((i) => (
              <li key={i.id} className={i.done ? "done" : ""}>
                <button
                  type="button"
                  className="box"
                  aria-label={i.done ? "Mark as not done" : "Mark as done"}
                  onClick={() => {
                    // Ticked on the list as stored: the page's copy may be older than a tick made meanwhile.
                    void updateValue(LOCKOUT_KEY, (stored) =>
                      stored ? { ...(stored as Lockout), items: (stored as Lockout).items.map((x) => (x.id === i.id ? { ...x, done: !i.done } : x)) } : stored,
                    );
                  }}
                >
                  {i.done ? "✓" : ""}
                </button>
                <span>
                  {i.label}
                  {i.last4 && <span className="gk-muted"> ····{i.last4}</span>}
                </span>
                {i.href && !i.done && (
                  <a href={i.href} target="_blank" rel="noreferrer">
                    New key ↗
                  </a>
                )}
                {i.id === "bucket" && !i.done && <a href="#sync">Paste it</a>}
              </li>
            ))}
          </ul>
          {!openItems.length && (
            <button type="button" className="gk-btn small ghost" onClick={() => void platform().storage.remove(LOCKOUT_KEY)}>
              Done
            </button>
          )}
        </div>
      )}

      <div className="devices">
        {rows?.map((row) => {
          const stale = !row.removed && row.record && Date.now() - Date.parse(row.record.lastSync) > 60 * DAY;
          return (
            <div key={row.id} className={`dev${row.removed ? " gone" : ""}${stale ? " stale" : ""}`}>
              <div className="ic" aria-hidden="true">
                {/* A monogram in ink: no emoji in the chrome. */}
                {(BROWSER_NAME[row.record?.browser ?? ""] ?? row.name).slice(0, 1).toUpperCase()}
              </div>
              {renaming?.id === row.id ? (
                <form
                  className="rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                  }}
                >
                  <input
                    autoFocus
                    aria-label="Device name"
                    maxLength={60}
                    value={renaming.name}
                    onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                    onKeyDown={(e) => e.key === "Escape" && setRenaming(undefined)}
                  />
                  <button type="submit" className="gk-btn small primary">
                    Rename
                  </button>
                  <button type="button" className="gk-btn small ghost" onClick={() => setRenaming(undefined)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="nm">
                  {row.name}
                  {row.current && <span className="tag">This device</span>}
                  {row.removed && <span className="tag gone">Removed</span>}
                  {stale && <span className="tag gone">Not seen for {Math.round((Date.now() - Date.parse(row.record!.lastSync)) / DAY)} days</span>}
                </div>
              )}
              <div className="act">
                {!row.removed && renaming?.id !== row.id && (
                  <Menu
                    label={`More for ${row.name}`}
                    entries={[
                      { label: "Rename", icon: "text", run: () => setRenaming({ id: row.id, name: row.name }) },
                      ...(facts?.actions(row) ?? []).map((a) => ({ label: a.label, icon: "close" as const, ...(a.note ? { note: a.note } : {}), run: () => void act(a) })),
                      ...(row.current
                        ? []
                        : [
                            {
                              label: "Remove and erase its copy…",
                              icon: "trash" as const,
                              note: "For a lost device: it gets nothing new and erases its library when it comes online.",
                              run: () => setRemoving(row),
                            },
                          ]),
                    ]}
                  />
                )}
              </div>
              <div className="meta">{renaming?.id === row.id ? "The name shows on all your devices" : meta(row, facts?.fact(row))}</div>
            </div>
          );
        })}
        {facts?.waiting.map((w) => (
          <div key={w.id} className="dev waiting">
            <div className="ic" aria-hidden="true">
              {w.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="nm">{w.name}</div>
            <div className="act">
              <button type="button" className="gk-btn small ghost" onClick={() => void act(w.action)}>
                {w.action.label}
              </button>
            </div>
            <div className="meta">{w.line}</div>
          </div>
        ))}
      </div>
      <p className="gk-muted small">Lost one? Remove it here: it stops getting anything new, and erases its copy if it comes back online.</p>

      {removing && (
        <RemoveSheet
          settings={settings}
          row={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => {
            setRemoving(undefined);
            void refresh();
          }}
        />
      )}
    </section>
  );
}

function RemoveSheet({ settings, row, onClose, onRemoved }: { settings: RemoteSettings; row: DeviceRow; onClose: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem>();
  const target = targetOf(settings).devices;
  const bucket = isBucket(settings);
  const items = lockoutItems(settings, row.record);
  const keys = items.filter((i) => i.id !== "bucket");
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await removeDevice(settings, row, target?.remove ? (id) => target.remove!(settings, id) : undefined);
      void browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" });
      onRemoved();
    } catch (e) {
      // removeDevice's own refusals are already plain words.
      setError(e instanceof Error && e.constructor === Error ? { message: e.message } : explain(e));
      setBusy(false);
    }
  };
  return (
    <Sheet title={`Remove "${row.name}"?`} onClose={onClose}>
      <div className="blk now">
        <h4>✓ Right away</h4>
        <ul>
          {target?.removed && <li>{target.removed.now}</li>}
          {settings.encrypt && <li>Pictures you keep from now on are locked with a new key it never gets.</li>}
          <li>If it comes online with GonnaKeepThis, it erases its library and keys.</li>
        </ul>
      </div>
      <div className="blk cant">
        <h4>What removing can't do</h4>
        <ul>
          <li>It can't take back what's already on that device: pictures synced before now, and its keys.</li>
          {bucket && (
            <li>
              Your bucket has no lock the add-on can turn: until you replace its access key, that device can still delete or scramble what's in it. Your
              other devices keep 30 days of anything removed that way.
            </li>
          )}
        </ul>
      </div>
      {(items.length > 0 || bucket) && (
        <div className="blk you">
          <h4>☞ Then it's up to you</h4>
          {keys.length > 0 && <p>Make new keys for the ones it held, so the old ones stop working. Your other devices get the new ones.</p>}
          <ul className="todo">
            {items.map((i) => (
              <li key={i.id}>
                <span className="box" />
                <span>
                  {i.label}
                  {i.last4 && <span className="gk-muted"> ····{i.last4}</span>}
                </span>
                {i.href && (
                  <a href={i.href} target="_blank" rel="noreferrer">
                    New key ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="gk-muted small">This list stays at the top of Devices until you tick it off.</p>
        </div>
      )}
      {error && (
        <StatusLine state="error" detail={error.detail}>
          {error.message}
        </StatusLine>
      )}
      <div className="sheet-actions">
        <button type="button" className="gk-btn danger" disabled={busy} onClick={() => void go()}>
          {busy ? "Removing…" : `Remove ${row.name}`}
        </button>
        <button type="button" className="gk-btn ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
