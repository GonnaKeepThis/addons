import { useEffect, useState } from "react";
import { platform } from "../../lib/platform";
import { Menu } from "../../ui/components";
import { KEYS_DEFAULT_KEY, keyTravel, type KeyTravel, setScope, travels } from "../../lib/key-scope";
import { SETTINGS_KEY } from "../../lib/remote-settings";
import { SETTINGS_SYNC_KEY } from "../../lib/settings-sync";

/** Where keys travel, kept fresh while the page is open. */
export function useKeyTravel(): KeyTravel | undefined {
  const [travel, setTravel] = useState<KeyTravel>();
  useEffect(() => {
    void keyTravel().then(setTravel);
    return platform().storage.watch([SETTINGS_KEY, SETTINGS_SYNC_KEY, KEYS_DEFAULT_KEY], () => void keyTravel().then(setTravel));
  }, []);
  return travel;
}

/** "On all your devices" or "Only this device" beside a connected key, with the switch in a small menu. Nothing when keys can't travel. */
export function KeyScope({ id, travel }: { id: string; travel: KeyTravel | undefined }) {
  if (!travel) return null;
  // Keys can't travel yet: still say where this one lives, and what would share it (never a missing control).
  if (travel.kind !== "on")
    return (
      <span className="key-scope-off">
        Only this device ·{" "}
        {travel.kind === "not-encrypted" ? (
          <>
            keys travel only in an encrypted library: <a href="#connect-sync">Sync</a>
          </>
        ) : travel.syncOn ? (
          <>
            turn on Bring my settings along in <a href="#devices">Sync, Devices</a> to use it on all of them
          </>
        ) : (
          <>
            turn on <a href="#connect-sync">Sync</a> to use it on all of them
          </>
        )}
      </span>
    );
  const all = travels(travel, id);
  return (
    <Menu
      label="Where this key is used"
      className={`key-scope${all ? " all" : " here"}`}
      trigger={all ? "On all your devices" : "Only this device"}
      head={all ? "Your other devices use this key too." : "Your other devices use their own key."}
      entries={[
        all
          ? { label: "Use a different key only on this device", icon: "lock", run: () => void setScope([id], true) }
          : { label: "Use it on all my devices", icon: "repeat", run: () => void setScope([id], false) },
      ]}
    />
  );
}

/**
 * Remove for a key: one Remove when it lives only here; when it travels,
 * "Stop using it on this device" or "Remove from all my devices".
 */
export function KeyRemove({ id, travel, onRemove }: { id: string; travel: KeyTravel | undefined; onRemove: (everywhere: boolean) => Promise<void> }) {
  if (travel?.kind !== "on" || !travels(travel, id))
    return (
      <button type="button" className="linkish danger" onClick={() => void onRemove(false)}>
        Remove
      </button>
    );
  return (
    <Menu
      label="Remove this key"
      className="linkish danger"
      trigger="Remove"
      entries={[
        {
          label: "Stop using it on this device",
          icon: "close",
          run: () =>
            void (async () => {
              await setScope([id], true);
              await onRemove(false);
            })(),
        },
        { label: "Remove from all my devices", icon: "trash", run: () => void onRemove(true) },
      ]}
    />
  );
}

/** Before connecting a key: whether it will travel, said once; the answer is the default afterwards. */
export function KeyWhere({
  travel,
  where,
  onWhere,
}: {
  travel: KeyTravel | undefined;
  where: "all" | "here";
  onWhere: (w: "all" | "here") => void;
}) {
  if (!travel) return null;
  if (travel.kind === "off")
    return (
      <p className="key-where gk-muted small">
        <b>Stays on this device.</b> To use keys on all your devices, turn on{" "}
        {travel.syncOn ? <a href="#devices">Bring my settings along in Sync, Devices</a> : <a href="#connect-sync">Sync</a>}.
      </p>
    );
  if (travel.kind === "not-encrypted")
    return (
      <p className="key-where gk-muted small">
        <b>Stays on this device.</b> Keys travel to your other devices only in an end-to-end encrypted library.
      </p>
    );
  if (!travel.preference) return null; // The two Connect buttons ask.
  return (
    <p className="key-where gk-muted small">
      {where === "all" ? "On all your devices" : "Only this device"} ·{" "}
      <button type="button" className="linkish" onClick={() => onWhere(where === "all" ? "here" : "all")}>
        {where === "all" ? "only here" : "on all my devices"}
      </button>
    </p>
  );
}

/**
 * Where a saved key lives, in words that follow its real state: for intros
 * and leads that used to say "it stays on this device" before keys could travel.
 */
export function keyHome(travel: KeyTravel | undefined, id: string | undefined): string {
  if (id && travel?.kind === "on" && travels(travel, id)) return "it is sent only to that provider, and reaches your other devices only inside your encrypted library";
  return "it stays on this device and is sent only to that provider";
}

/** The setting id a provider's key is stored under (lib/settings-sync.ts). */
export const keyIdOf = (provider: "anthropic" | "openrouter" | "openai" | "gemini" | "fal") =>
  provider === "anthropic" ? "secret.ai.anthropic" : provider === "gemini" ? "secret.ai.gemini" : provider === "fal" ? "secret.ai.fal" : "secret.ai.openai";

/**
 * A key already saved here, where its settings live: which key it is, where
 * it is used, and (for a key that was never offered to the other devices,
 * such as one saved before keys could travel) the same question Connect asks.
 */
export function KeyShare({ id, name, value, travel }: { id: string; name: string; value: string; travel: KeyTravel | undefined }) {
  if (!travel || !value.trim()) return null;
  // Keys can't travel yet: the key's line still says where it lives and what would share it.
  if (travel.kind !== "on")
    return (
      <div className="key-share">
        <div className="key-line">
          <span>
            Your {name} <span className="gk-muted">····{value.trim().slice(-4)}</span>
          </span>
          <KeyScope id={id} travel={travel} />
        </div>
      </div>
    );
  const all = travels(travel, id);
  return (
    <div className="key-share">
      <div className="key-line">
        <span>
          Your {name} <span className="gk-muted">····{value.trim().slice(-4)}</span>
        </span>
        <KeyScope id={id} travel={travel} />
      </div>
      {!all && travel.preference !== "here" && (
        <div className="key-ask">
          <p>
            Only this device has it, so your other devices can't tag yet. Use it on all your devices? It travels only inside your
            encrypted library.
          </p>
          <div className="row-actions">
            <button type="button" className="gk-btn primary" onClick={() => void setScope([id], false)}>
              Use it on all my devices
            </button>
            <button type="button" className="gk-btn ghost" onClick={() => void platform().storage.set({ [KEYS_DEFAULT_KEY]: "here" })}>
              Keep it on this device
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
