import { record } from "./diary";
import { cleanProblem } from "@gonnakeepthis/library";
import { IndexedDbSyncBaseStore } from "@gonnakeepthis/sync/indexeddb";
import { DeviceRemovedError, isEncrypted, RollbackError, type SyncReport, syncLibrary } from "@gonnakeepthis/sync";
import type { ObjectStore } from "@gonnakeepthis/core";
import { extras } from "#gk-extras";
import type { AfterSyncNote, SyncFailureAnswer, SyncLockContext } from "./extras/types";
import { explain, isUnreachable, logFailure, passesByItself, refOf } from "./problem";
import { MASS_DELETE_KEY, noteHeld } from "./held-deletes";
import { cacheDeviceNames } from "./device-names";
import { CARRY_ON_KEY, takeCarryOn } from "./older-library";
import { clearInheritedNsfw } from "./nsfw-inherited";
export { MASS_DELETE_KEY };
import { forgetEverything, heldSecrets, openRemote, whereabouts, writeOwnRecord } from "./devices";
import {
  buildPlainStore,
  isBucket,
  loadSettings,
  loadStatus,
  missingFields,
  originPattern,
  prefixOf,
  RETRY_QUIET,
  retryDelay,
  SETTINGS_KEY,
  changeSettings,
  saveStatus,
  type RemoteSettings,
  type SyncStatus,
} from "./remote-settings";
import { noteSettingChanges, runSettingsSync } from "./settings-sync";
import { browserSettingsEnv, settingKeys } from "./settings-sync-env";
import { libraryTrash } from "./trash";
import { platform } from "./platform";
import { providerName } from "./sync-line";


async function takeMassDeleteChoice(): Promise<"apply" | "restore" | undefined> {
  const v = (await browser.storage.local.get(MASS_DELETE_KEY))[MASS_DELETE_KEY];
  if (v !== "apply" && v !== "restore") return undefined;
  await platform().storage.remove(MASS_DELETE_KEY);
  return v;
}
import { browserName } from "./browser-name";
import { hasAccess } from "./permissions";
import { addSyncEvent, eventFrom, idleLine, loadSyncEvents } from "./sync-events";
import { getStorage } from "./storage";
import { diffIds, recordActivity } from "./activity";

const ALARM = "gonnakeepthis-sync";
/** One sync shortly after a keep, so the picture reaches the other browsers in about a minute. */
const SOON = "gonnakeepthis-sync-soon";
let base: IndexedDbSyncBaseStore | undefined;
let running: Promise<SyncStatus> | undefined;
/** Syncs and the steps that must not overlap one (sign out and remove, move) run one after another. */
let lock: Promise<unknown> = Promise.resolve();
/** Steps queued or running under the lock. */
let holding = 0;
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  holding++;
  const next = lock.then(work, work).finally(() => holding--);
  lock = next.catch(() => undefined);
  return next;
}

/** Whether a sync (or a step that must not overlap one) is under way: an update waits for it (lib/update-wait.ts). */
export const syncRunning = (): boolean => holding > 0;

/** Runs one sync. Concurrent calls share the run in progress (or the one waiting its turn). */
export function runSync(): Promise<SyncStatus> {
  running ??= exclusive(doSync).finally(() => {
    running = undefined;
  });
  return running;
}

/**
 * The library changed in this browser (any context): send it along with a
 * sync in about a minute, like a keep. A sync's own writes ask too; that
 * extra sync finds nothing and writes nothing, and dropping changes made
 * while a sync runs would be worse.
 */
export async function libraryChangedHere(): Promise<void> {
  await syncSoon();
}

async function doSync(): Promise<SyncStatus> {
  const settings = await loadSettings();
  const prior = await loadStatus();
  const finish = async (state: SyncStatus["state"], message: string, report?: SyncReport, detail?: string, extra?: SyncStatus["extra"], tries?: number, older?: SyncStatus["older"]) => {
    const status: SyncStatus = { state, at: new Date().toISOString(), message, ...(detail ? { detail } : {}), ...(extra !== undefined ? { extra } : {}), ...(tries ? { tries } : {}), ...(older ? { older } : {}), ...(report ? { received: report.unchanged ? 0 : report.pulled + report.merged + report.deletedLocally } : {}) };
    await saveStatus(status);
    // A quiet retry stays out of the history and the diary until it lasts; then it's noted once.
    const quiet = tries !== undefined && tries !== RETRY_QUIET;
    if (state !== "running" && settings.enabled && !quiet)
      await addSyncEvent(eventFrom(report, { at: status.at, browser: browserName(), target: settings.preset, state, message })).catch(() => undefined);
    // The far side's reference code for the answer that failed goes into this device's problem list (not on screen), so a report leads to the exact log lines.
    if (state === "error" && settings.enabled && !quiet) await record({ kind: "problem", where: "sync", what: `${cleanProblem(message)}${failedRef ? ` (ref ${failedRef})` : ""}` });
    return status;
  };
  let failedRef: string | undefined;
  // The person's go to carry on from a restored library, and their answer on held deletes, count for one sync.
  // A run that failed by itself (a blip) hands the safe ones back for the retry, so a network hiccup
  // doesn't quietly throw away what the person chose and bring the banner back.
  let carryOn = false;
  let massChoice: "apply" | "restore" | undefined;
  let choicesUsed = false;
  const giveBackChoices = async () => {
    if (choicesUsed) return;
    choicesUsed = true;
    // Only what is safe to apply later whatever then: carrying on and putting back delete nothing.
    // "Apply" was a yes to the deletes held then; a failed run may have changed which ones those are.
    const back: Record<string, unknown> = {};
    if (carryOn) back[CARRY_ON_KEY] = true;
    if (massChoice === "restore") back[MASS_DELETE_KEY] = massChoice;
    if (Object.keys(back).length) await platform().storage.set(back).catch(() => undefined);
  };
  /** A failure that passes by itself: no alarm, a retry soon, and a plain line; after RETRY_QUIET in a row it needs a look. */
  const tryAgain = async (error: unknown, offline = false) => {
    await giveBackChoices();
    const tries = (prior?.state === "error" ? (prior.tries ?? 0) : 0) + 1;
    const minutes = retryDelay(tries);
    console.info(`GonnaKeepThis sync: trying again in ${minutes} min`, error);
    await browser.alarms.create(SOON, { delayInMinutes: minutes });
    const problem = explain(error);
    failedRef = refOf(error);
    const blip = offline ? "This device is offline." : isUnreachable(error) ? `Couldn't reach ${providerName(settings)} just now.` : problem.message.replace(/ ?Nothing was lost; the next sync tries again\.$/, "");
    const message =
      tries < RETRY_QUIET
        ? `${blip} Trying again in ${minutes} min.`
        : isUnreachable(error)
          ? `Couldn't reach ${providerName(settings)} ${tries} times in a row. Check this device's connection${isBucket(settings) ? " and the endpoint URL in the Control Center, Sync, under Change storage" : ""}. Trying again in ${minutes} min.`
          : `${problem.message} It happened ${tries} times in a row.`;
    return finish("error", message, undefined, problem.detail, undefined, tries);
  };
  if (!settings.enabled) return finish("error", "Remote storage is turned off.");
  const missing = missingFields(settings);
  if (missing.length) return finish("error", `Remote storage is missing: ${missing.join(", ")}.`);
  const origins = [originPattern(settings)];
  if (!(await hasAccess(origins))) {
    return finish("error", `This device has not allowed GonnaKeepThis to reach ${origins[0]!.replace(/^[a-z]+:\/\/(\*\.)?/, "").replace(/\/\*$/, "")} yet. Press Sync now to allow it.`);
  }

  // Offline (a laptop waking up): don't even try, just come back soon.
  if (globalThis.navigator?.onLine === false) return tryAgain(new TypeError("Failed to fetch: this device is offline"), true);

  carryOn = await takeCarryOn();
  massChoice = await takeMassDeleteChoice();
  await finish("running", "Syncing…");
  try {
    base ??= new IndexedDbSyncBaseStore();
    const remote = await openRemote(settings);
    const before = await libraryIds();
    const report = await syncLibrary({
      local: getStorage(),
      remote: remote.store,
      base,
      prefix: prefixOf(settings),
      trash: libraryTrash(),
      massDelete: massChoice ?? "hold",
      deviceId: remote.deviceId,
      ...(carryOn ? { afterRestore: true } : {}),
    });
    // The remote took no writes, so nothing was agreed: carrying on and putting back still wait for a round that can write.
    if (report.manifestRefused) await giveBackChoices();
    else choicesUsed = true;
    // The one-time NSFW clean-up runs after a sync, once marks set by hand on other browsers are here.
    // Inside this run, so an update or the next sync waits for it.
    await clearInheritedNsfw(getStorage(), browser.storage.local).catch(() => undefined);
    if (!report.unchanged) await noteHeld(report.heldDeletes, { id: report.heldBy, name: await nameOf(remote.store, prefixOf(settings), report.heldBy) });
    void libraryTrash().prune().catch(() => undefined);
    if (report.errors.length) console.warn("GonnaKeepThis sync:", report.errors);
    if (settings.settingsSync) await syncSettingsToo(settings, remote.store);
    await recordThisDevice(settings, remote.store, remote.deviceId);
    if (before && !report.unchanged && (report.pulled || report.deletedLocally)) await noteChanges(before);
    // What the extras do after a sync (their own reads of the far side). Their trouble never fails a sync that worked.
    const note = await afterSync(settings, report, remote.deviceId, remote.store);
    let line = summarize(report);
    if (line === "Up to date.") line = idleLine(await loadSyncEvents().catch(() => []));
    return finish(report.errors.length ? "error" : "ok", line, report, undefined, note?.extra);
  } catch (error) {
    failedRef = refOf(error);
    if (error instanceof DeviceRemovedError) {
      await forgetThisDevice();
      return finish("error", REMOVED_LINE);
    }
    // A failure the extras' target understands better: a line to show, a quiet retry, or a wait the far side asks for.
    const answer = await askExtras(error, settings);
    if (answer?.do === "show") return finish("error", answer.message, undefined, answer.detail);
    if (answer?.do === "retry") return tryAgain(error);
    if (answer?.do === "wait") {
      await browser.alarms.create(SOON, { delayInMinutes: answer.minutes });
      return finish("error", answer.message, undefined, answer.detail, undefined, 1);
    }
    if (passesByItself(error)) return tryAgain(error);
    if (error instanceof RollbackError && error.counts) {
      const problem = explain(error);
      return finish("error", problem.message, undefined, problem.detail, undefined, undefined, error.counts);
    }
    console.error("GonnaKeepThis sync failed", error);
    if (!settings.encrypt && (await isEncrypted(buildPlainStore(settings), prefixOf(settings)).catch(() => false))) {
      return finish("error", "This library is encrypted. Open the Control Center, Sync, choose Change storage, turn on encryption and enter its passphrase.");
    }
    const problem = explain(error);
    return finish("error", problem.message, undefined, problem.detail);
  }
}

const REMOVED_LINE = "Another device removed this one from the library, so it forgot the library and its keys here.";

/** The extras' step after a sync that worked. A throw is logged and the sync still counts as done. */
async function afterSync(settings: RemoteSettings, report: SyncReport, deviceId: string, store: ObjectStore): Promise<AfterSyncNote | undefined> {
  try {
    return (await extras.sync?.afterSync?.(settings, report, { deviceId, store })) ?? undefined;
  } catch (error) {
    logFailure("a step after sync failed", error);
    return undefined;
  }
}

/** The extras' answer to a failed sync. Their own trouble leaves the failure to sync. */
async function askExtras(error: unknown, settings: RemoteSettings): Promise<SyncFailureAnswer | undefined> {
  try {
    return await extras.sync?.onFailure?.(error, settings, { forgetThisDevice });
  } catch (trouble) {
    logFailure("reading a sync failure failed", trouble);
    return undefined;
  }
}

/** A device's name for "deleted on <device>"; refreshes the name cache. Never fails the sync. */
async function nameOf(store: ObjectStore, prefix: string, id: string | undefined): Promise<string | undefined> {
  try {
    const names = await cacheDeviceNames(store, prefix);
    return id ? names[id] : undefined;
  } catch {
    return undefined;
  }
}

/** Settings ride along with the library. A failure here never fails the library's sync. */
async function syncSettingsToo(settings: RemoteSettings, store: ObjectStore): Promise<void> {
  try {
    const result = await runSettingsSync({
      ...(await browserSettingsEnv()),
      store,
      prefix: prefixOf(settings),
      encrypted: settings.encrypt && !!settings.masterKey,
    });
    if (result.applied.length || result.notHere.length || result.conflicts.length) console.info("GonnaKeepThis settings sync:", result);
  } catch (error) {
    logFailure("settings sync failed", error);
  }
}

/** This device's record in the bucket (the device list). A failure never fails the sync. */
async function recordThisDevice(settings: RemoteSettings, store: ObjectStore, deviceId: string): Promise<void> {
  try {
    const env = await browserSettingsEnv();
    await writeOwnRecord({ store, prefix: prefixOf(settings), deviceId, where: await whereabouts(), holds: await heldSecrets(env) });
  } catch (error) {
    logFailure("device record failed", error);
  }
}

async function forgetThisDevice(): Promise<void> {
  const env = await browserSettingsEnv();
  await forgetEverything({
    area: browser.storage.local as never,
    settings: env.settings,
    remoteKey: SETTINGS_KEY,
    clearLibrary: () => getStorage().clear(),
    clearOthers: async () => {
      base ??= new IndexedDbSyncBaseStore();
      await base.clear();
      const trash = libraryTrash();
      await trash.remove((await trash.list()).map((r) => r.id));
    },
  });
}

let settleHere: () => Promise<void> = async () => undefined;
/** What holdingSync's settle waits for (the worker's text reader, entrypoints/background.ts). */
export function beforeRemovingHere(settle: () => Promise<void>): void {
  settleHere = settle;
}

/**
 * Runs `work` holding the sync lock, so no sync starts before it ends; its
 * own syncs run inside (ctx.sync). For steps that must not overlap a sync,
 * like the extras' "remove the library here" or "move to a new address".
 */
export function holdingSync<T>(work: (ctx: SyncLockContext) => Promise<T>): Promise<T> {
  return exclusive(() =>
    work({
      sync: doSync,
      base: () => (base ??= new IndexedDbSyncBaseStore()),
      settle: () => settleHere().catch(() => undefined),
    }),
  );
}

async function libraryIds(): Promise<Set<string> | undefined> {
  return getStorage()
    .listCaptures()
    .then((list) => new Set(list.map((c) => c.id)))
    .catch(() => undefined);
}

/** "12 pictures arrived from your other browser" for the Settings map (lib/activity.ts). */
async function noteChanges(before: Set<string>): Promise<void> {
  const after = await libraryIds();
  if (!after) return;
  const { arrived, removed } = diffIds(before, after);
  const store = browser.storage.local;
  if (arrived.length) await recordActivity(store, { kind: "arrived", ids: arrived }).catch(console.warn);
  if (removed.length) await recordActivity(store, { kind: "removed", ids: removed }).catch(console.warn);
  // The diary tells these apart from keeps made here: counts only.
  if (arrived.length || removed.length) await record({ kind: "arrived", by: "sync", count: arrived.length, ...(removed.length ? { removed: removed.length } : {}) });
}

const pictures = (n: number) => `${n} picture${n === 1 ? "" : "s"}`;

/** What a sync did, in the words a person would use. Counts are pictures. */
/** One line on a sync. On a shelf others write to, pictures from a newer build are someone else's: say whose move it is. */
export function summarize(r: SyncReport, where: "library" | "shared" = "library"): string {
  const parts: string[] = [];
  if (r.pushed) parts.push(`${r.pushed} sent`);
  if (r.pulled) parts.push(`${r.pulled} received`);
  if (r.merged) parts.push(`${r.merged} changed on both devices and joined`);
  const removed = r.deletedLocally + r.deletedRemotely;
  if (removed) parts.push(`${removed} removed`);
  let text = parts.length ? `Synced: ${parts.join(", ")}.` : r.createdRemote ? "First sync done." : "Up to date.";
  if (r.carriedOn) text = `Carried on after a restore. ${r.pushed ? `${pictures(r.pushed)} put back` : "Nothing was missing"}, nothing deleted.${r.pulled ? ` ${pictures(r.pulled)} received.` : ""}`;
  if (r.restored) text += ` ${pictures(r.restored)} put back on all your devices.`;
  if (r.refilled) text += ` This device had lost ${pictures(r.refilled)} since the last sync, so ${r.refilled === 1 ? "it was" : "they were"} brought back rather than removed everywhere.`;
  if (r.heldDeletes.length) {
    const n = r.heldDeletes.length;
    text += ` Another device removed ${pictures(n)}; ${n === 1 ? "it stays" : "they stay"} here until you choose, in the library.`;
  }
  if (r.refusedUploads) {
    const n = r.refusedUploads;
    text += ` ${pictures(n)} ${n === 1 ? "stays" : "stay"} on this device: the library is ${r.refusedBecause === "full" ? "full" : "read-only"}.`;
  }
  if (r.errors.length) text += ` ${pictures(r.errors.length)} did not go through; the next sync tries again.`;
  if (r.unreadableLocal) text += ` ${pictures(r.unreadableLocal)} on this device could not be read and ${r.unreadableLocal === 1 ? "was" : "were"} left alone.`;
  if (r.unreadableRemote.length)
    text +=
      where === "shared"
        ? ` Someone in it has a newer GonnaKeepThis: update to see ${pictures(r.unreadableRemote.length)} they added.`
        : ` ${pictures(r.unreadableRemote.length)} need${r.unreadableRemote.length === 1 ? "s" : ""} a newer version of GonnaKeepThis.`;
  return text;
}

/** Asks for a sync in about a minute; more keeps meanwhile share it. Only when sync is on and complete. */
export async function syncSoon(): Promise<boolean> {
  const settings = await loadSettings();
  if (!settings.enabled || missingFields(settings).length) return false;
  if (!(await browser.alarms.get(SOON))) await browser.alarms.create(SOON, { delayInMinutes: 1 });
  return true;
}

/** Keeps the periodic alarm in line with the settings without resetting its timer on every wake. */
async function schedule(): Promise<void> {
  const settings = await loadSettings();
  const period = settings.enabled && missingFields(settings).length === 0 ? settings.autoSyncMinutes : 0;
  const existing = await browser.alarms.get(ALARM);
  if (!period) {
    if (existing) await browser.alarms.clear(ALARM);
    return;
  }
  if (existing?.periodInMinutes === period) return;
  await browser.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: period });
}

/** A settings change is stamped right away (its time decides between browsers) and sent with a sync in about a minute. */
async function noteSettingsSoon(keys: string[]): Promise<void> {
  const watched = await settingKeys();
  if (!keys.some((k) => watched.has(k))) return;
  const settings = await loadSettings();
  if (!settings.enabled || !settings.settingsSync) return;
  await noteSettingChanges(await browserSettingsEnv()).catch(console.warn);
  await syncSoon();
}

/** Wires sync's alarm and settings watch into the background worker; "sync now" is a route. Call once. */
export function registerSync(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM || alarm.name === SOON) void runSync();
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (SETTINGS_KEY in changes) void schedule();
    void noteSettingsSoon(Object.keys(changes));
  });
  void schedule();
}
