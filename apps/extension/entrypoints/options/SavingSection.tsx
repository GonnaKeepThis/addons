import { SyncFooter } from "./SyncFooter";
import { isParked } from "../../lib/parked";
import { useEffect, useState } from "react";
import { savingFeature, watchedKeys } from "../../lib/features";
import { platform } from "../../lib/platform";
import {
  saveSavingSettings,
  type SavingSettings,
} from "../../lib/saving-settings";
import { useFollowStorage } from "./useFollow";
import {
  changeFollow,
  readFollow,
  REDDIT_FOLLOW_KEY,
  type RedditFollow,
} from "../../lib/reddit-import";
import { timeAgo } from "../../ui/time";
import { CAP, MAX_AGE_MS, parsePool } from "../../lib/seen/pool";
import { parseSeen, SEEN_KEY, SEEN_MESSAGE, SEEN_POOL_KEY } from "../../lib/seen/store";

/** What Keep stores: the file, or a link with the conversation and a thumbnail. */
export function SavingSection() {
  const [settings, setSettings] = useState<SavingSettings>();
  const read = () =>
    void savingFeature.here(platform()).then((h) => setSettings(h.settings));
  useEffect(read, []);
  useFollowStorage(watchedKeys(savingFeature), read);
  if (!settings) return null;
  const update = (patch: Partial<SavingSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void saveSavingSettings(next);
  };

  return (
    <section className="card" id="saving">
      <h2>Keeping</h2>
      {isParked("keepLink") ? (
        <p className="lead">
          Every Keep stores the file, where it came from and the conversation
          around it.
        </p>
      ) : (
        <>
          <p className="lead">
            Every Keep stores where it came from and the conversation around it,
            plus a small thumbnail. You choose whether the file itself is kept
            too.
          </p>
          <label className="check">
            <input
              type="radio"
              name="store"
              checked={settings.store === "file"}
              onChange={() => update({ store: "file" })}
            />
            <span>
              <b>Keep the file</b> (recommended). Pastes instantly and survives
              the post being deleted.
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="store"
              checked={settings.store === "link"}
              onChange={() => update({ store: "link" })}
            />
            <span>
              <b>Keep a link</b>. Uses almost no space; the original is fetched
              from the post when you use it. Posts do get deleted, and then only
              the thumbnail and the conversation remain.
            </span>
          </label>
          {settings.store === "link" && (
            <label className="check">
              <input
                type="checkbox"
                checked={settings.keepWhenUsed}
                onChange={(e) => update({ keepWhenUsed: e.target.checked })}
              />
              Keep the file of anything I use, so the ones I reach for never
              disappear
            </label>
          )}
        </>
      )}
      <RedditFollowSwitch />
      <SeenSwitch />
      {!isParked("keepLink") && (
        <p className="lead">
          This applies to new keeps. Any item kept as a link can be kept as a
          file from its page.
        </p>
      )}
      <StorageUse />
      <SyncFooter items={savingFeature.syncRows({ settings })} />
    </section>
  );
}

/** What you save on Reddit comes in by itself (lib/reddit-import.ts). This device only: it uses the Reddit sign-in here. */
function RedditFollowSwitch() {
  const [follow, setFollow] = useState<RedditFollow>();
  const read = () => void readFollow(platform().storage).then(setFollow);
  useEffect(read, []);
  useFollowStorage([REDDIT_FOLLOW_KEY], read);
  if (!follow) return null;
  const turn = async (on: boolean) => {
    await changeFollow(platform().storage, (current) => ({ ...current, on }));
  };
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={follow.on}
          onChange={(e) => void turn(e.target.checked)}
        />
        <span>
          <b>Bring in what I save on Reddit</b>, every few hours, with the
          Reddit sign-in on this device.
        </span>
      </label>
      {follow.on && follow.signedOut && (
        <p className="lead needs-you">
          Nobody is signed in to Reddit here, so nothing comes in. Sign in to
          Reddit and it carries on.
        </p>
      )}
      {follow.on && !follow.signedOut && follow.checkedAt !== undefined && (
        <p className="lead" data-testid="reddit-follow-line">
          Last looked {timeAgo(new Date(follow.checkedAt).toISOString())}
          {follow.added ? `, ${follow.added.toLocaleString()} new` : ""}.
        </p>
      )}
    </>
  );
}

/**
 * Seen lately (lib/seen): off until someone turns it on. What it remembers
 * never leaves this device, and turning it off forgets it.
 */
function SeenSwitch() {
  const [state, setState] = useState<{ on: boolean; count: number }>();
  const read = () =>
    void platform()
      .storage.get([SEEN_KEY, SEEN_POOL_KEY])
      .then((got) => setState({ on: parseSeen(got[SEEN_KEY]).on, count: parsePool(got[SEEN_POOL_KEY]).items.length }));
  useEffect(read, []);
  useFollowStorage([SEEN_KEY, SEEN_POOL_KEY], read);
  if (!state) return null;
  const clear = () => void platform().messages.send({ type: SEEN_MESSAGE, op: "clear" }).catch(() => undefined);
  const turn = async (on: boolean) => {
    await platform().storage.set({ [SEEN_KEY]: { on } });
    if (!on) clear();
  };
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={state.on} data-testid="seen-switch" onChange={(e) => void turn(e.target.checked)} />
        <span>
          <b>Remember what I scroll past</b>: reactions in Reddit threads you
          saw and did not keep wait under your library as “Seen lately”, for a
          second look.
        </span>
      </label>
      {state.on && (
        <p className="lead" data-testid="seen-line">
          {state.count === 0 ? "Nothing remembered yet." : `${state.count.toLocaleString()} remembered.`} At most {CAP}, none longer than{" "}
          {Math.round(MAX_AGE_MS / 86400e3)} days, only on this device, and not in private windows. Turning it off forgets them.{" "}
          {state.count > 0 && (
            <button type="button" className="linkish" onClick={clear}>
              Forget them now
            </button>
          )}
        </p>
      )}
    </>
  );
}

/**
 * How much the library takes on this device. The manifest asks for
 * unlimitedStorage, so there is no quota to show: Chrome lifts the origin cap
 * and leaves unlimited origins out of eviction, and Firefox grants the
 * extension "persistent-storage" on install. navigator.storage.persist() is
 * not called: it adds nothing in either browser, and in Firefox it can prompt.
 */
function StorageUse() {
  const [usage, setUsage] = useState<number>();
  useEffect(() => {
    const sm = navigator.storage;
    if (!sm?.estimate) return;
    sm.estimate().then(
      (e) => setUsage(e.usage ?? 0),
      () => undefined,
    );
  }, []);
  if (usage === undefined) return null;
  return (
    <p className="lead" data-testid="storage-use">
      Your library takes <b>{formatBytes(usage)}</b> on this device. There is no
      size limit besides your free disk space.
    </p>
  );
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
