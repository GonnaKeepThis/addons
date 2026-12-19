import { logFailure } from "@/lib/problem";
import { MADE_SAVED_MESSAGE, MadeSavedSchema, OPEN_ITEM_MESSAGE, OpenItemSchema, OpenMakerSchema } from "@/lib/maker-messages";
import { sentHereStore } from "../lib/picker/sent-here";
import { OPEN_MAKER_MESSAGE } from "@/lib/gif-sticker";
import { blobFromDataUrl, frameRecipe, takeSource, VIDEO_ACT_MESSAGE, VIDEO_CLIP_MESSAGE, VIDEO_FRAME_MESSAGE, VIDEO_OFFER_MESSAGE, VideoClipSchema, VideoFrameSchema, VideoOfferSchema, videoTakesOffered } from "@/lib/video-take";
import { videoInTab } from "@/lib/video-inject";
import { handClip } from "@/lib/clip-handoff";
import { keepMade } from "@/lib/maker-keep";
import { MAKER_MENU, makerUrlFor, registerMakerMenu } from "@/lib/maker-menu";
import { z } from "zod";
import { clearInheritedNsfw } from "@/lib/nsfw-inherited";
import { getStorage, onLibraryChange, SYNC_SOON_MESSAGE } from "@/lib/storage";
import { KEPT_MESSAGE, KeptIndex, KeptRequestSchema } from "@/lib/kept";
import { SEEN_MESSAGE, SeenRequestSchema, SeenStore } from "@/lib/seen/store";
import { UNKEEP_MESSAGE, UNKEEP_UNDO_MESSAGE, Unkeeper, UnkeepRequestSchema } from "@/lib/unkeep";
import { type EnrichRequest, FIND_ORIGINALS_MESSAGE, FindOriginalsSchema, SaveRequestSchema } from "@/lib/messages";
import { createRouter, route } from "@/lib/router";
import { handleSave } from "@/lib/save";
import { watchFinders } from "@/lib/finder-diary";
import { beforeRemovingHere, libraryChangedHere, registerSync, runSync, syncRunning, syncSoon } from "@/lib/sync-runner";
import { extras } from "#gk-extras";
import type { Routes } from "@/lib/router";
import { loadSettings as loadSyncSettings, SETTINGS_KEY as REMOTE_SETTINGS_KEY } from "@/lib/remote-settings";
import { leavesTo } from "@/lib/sync-line";
import { storedOrder } from "@/lib/picker/order";
import { readingAiHere } from "@/lib/ai-features";
import { AI_SETTINGS_KEY, loadAiSettings } from "@/lib/ai-settings";
import { checkOwnModelHere } from "@/lib/own-model-chrome";
import { OWN_MODEL_CHECK_MESSAGE } from "@/lib/own-model";

const OWN_MODEL_ALARM = "gonnakeepthis-own-model";
import { pagesOf } from "@/lib/ai-core/reads";
import {
  drainEnrichmentQueue,
  resumeAfterSettingsChange,
  ENRICH_ALARM,
  enrichRunning,
  enrichStatus,
  handleEnrichRequest,
  maybeAutoEnrich,
  offscreenVideoFrames,
} from "@/lib/enrich";
import { backfillDerived, deriveFromFile } from "@/lib/derive";
import { TextReader } from "@/lib/text-reader";
import { type Attempts, type FindOptions, type FindReport, findOriginals, ORIGINALS_KEY } from "@/lib/originals";
import { perceptualHashOf } from "@/lib/phash";
import { redditPacer } from "@/lib/reddit-pace";
import { REDDIT_HEARD_MESSAGE, REDDIT_TURN_MESSAGE } from "@/lib/reddit-pace-page";
import { OPEN_NORMAL_MESSAGE, PRIVATE_WHERE_MESSAGE } from "@/lib/private-window";
import { UPDATE_ALARM, UPDATE_ASK_MESSAGE, UPDATE_PENDING_KEY, UPDATE_RELEASED_MESSAGE, type UpdatePending, UpdateWaiter } from "@/lib/update-wait";
import { loadSavingSettings } from "@/lib/saving-settings";
import { PickerBackend } from "@/lib/picker/backend";
import { loadSuggestSettings, notePick } from "@/lib/suggest-settings";
import { cleanProblem, ContentDiaryEvent, hostOf, librarySnapshot, repeatsLifecycle } from "@gonnakeepthis/library";
import { watchUncaught } from "@/lib/problem-log";
import { DIARY_KEY, DIARY_MESSAGE, diaryKeepsWords, diaryStore, installType, keepEntry, record } from "@/lib/diary";
import { SUGGEST_KEY } from "@/lib/suggest-settings";
import { browserPickerImages } from "@/lib/picker/images";
import { installOmnibox } from "@/lib/omnibox";
import { PICKER_COPY_MESSAGE, PICKER_START_MESSAGE, PickerCopySchema, type PickerRequest, PickerRequestSchema, PickerStartSchema } from "@/lib/picker/messages";
import { START_PAGES } from "@/lib/picker/tile";
import { isNewRelease, UPDATED_KEY, type Updated } from "@/lib/what-changed";
import { PAGE_PICKER_MESSAGE, type PagePickerMessage } from "@/lib/welcome-try";
import { openPickerInTab, PICKER_COMMAND, PICKER_MENU, registerPickerMenu } from "@/lib/picker/open";
import { PAGE_COMMANDS, type PageCommand, RUN_COMMAND_MESSAGE, runCommandOnce, SHORTCUTS_MESSAGE, type ShortcutsReply } from "@/lib/shortcut-keys";
import { activeSites, SITES_KEY, syncSiteScripts } from "@/lib/sites";
import { noteSettingChanges, setOnlyHere } from "@/lib/settings-sync";
import { browserSettingsEnv } from "@/lib/settings-sync-env";
import { SETTING_SCOPE_MESSAGE, SettingScopeSchema } from "@/lib/key-scope";
import { KEEP_FOCUSED_COMMAND, KEEP_FOCUSED_MESSAGE, OVERLAY_KEY, parseOverlay } from "@/lib/overlay-settings";
import { dispatchCommand, switchCommands } from "@/lib/key-commands";
import { keepAlarm } from "@/lib/alarms";
import { sweepOrphans } from "@/lib/orphan-sweep";
import { libraryTrash } from "@/lib/trash";
import { reinjectOpenTabs } from "@/lib/reinject";
import { REDDIT_MATCHES, REDDIT_SCRIPT } from "@/lib/reddit-script";
import { isOverlayMenu, onOverlayMenuClick, renderOverlayMenu, toolbarContext } from "@/lib/overlay-menu";
import { folderForPass } from "@/lib/folder-handle";
import { folderWhere } from "@/lib/features/folder";
import { platform } from "@/lib/platform";
import { extraAiKeys } from "@/lib/extra-ai";
import { FOLDER_BUBBLE_ALARM, FOLDER_KEY, FOLDER_MIRROR_MESSAGE, FOLDER_SHOW_MESSAGE, FolderMirror, FolderShowRequest, parseFolderSettings } from "@/lib/folder-mirror";
import { firstKeepHint, takeHint } from "@/lib/hints";
import { recordActivity } from "@/lib/activity";
import { isParked } from "@/lib/parked";

/** Set by the build (wxt.config.ts): a constant, so a store build drops what it guards. */
declare const __GK_STORE__: boolean;
import { FOLLOW_OPEN_MS, REDDIT_CHECK_MESSAGE, REDDIT_FOLLOW_ALARM, REDDIT_FOLLOW_MESSAGE, RedditImport, REDDIT_START_MESSAGE, REDDIT_STOP_MESSAGE } from "@/lib/reddit-import";
import { importSeen } from "@/lib/import-seen";
import { removedPictures } from "@/lib/removed-pictures";
import { isKeepMenu, type KeepApi, keepFromMenu, KEEP_LINK_MENU, type MenuClick, registerKeepMenus, requestAccessIfNeeded } from "@/lib/keep";

/** The words on kept pictures, read on this device for search (lib/text-reader.ts). */
const textReader = new TextReader();
// Sign out and remove waits for words still to be read on pictures kept a moment ago (at most 30 s).
beforeRemovingHere(() => textReader.finish(30_000));

let hashing: Promise<number> | undefined;
/** Thumbnails and perceptual hashes (variant groups); no AI involved. */
function hashMissing() {
  hashing ??= (async () => {
    let done = await backfillDerived(getStorage(), { limit: 100, videoFrames: offscreenVideoFrames });
    // Pictures that arrived on a shelf (lib/extras/types.ts) get theirs in the shelf's own database.
    const shelves = extras.shelves;
    for (const shelf of (await shelves?.list?.()) ?? []) {
      if (done >= 100 || !shelves?.library) break;
      done += await backfillDerived(shelves.library(shelf.id, { readOnly: shelf.readOnly }), { limit: 100 - done, videoFrames: offscreenVideoFrames });
    }
    return done;
  })()
    .catch((error: unknown) => {
      console.warn(error);
      return 0;
    })
    .finally(() => {
      hashing = undefined;
      // After thumbnails: what shows in the grid first, then what search can find.
      textReader.soon();
    });
  return hashing;
}

let finding: Promise<FindReport> | undefined;
/** Keeps downloading or being stored now: an update waits for them (lib/update-wait.ts). */
let keepsUnderWay = 0;
function underWay<T>(work: Promise<T>): Promise<T> {
  keepsUnderWay++;
  return work.finally(() => keepsUnderWay--);
}
/** Swaps lesser copies (Reddit's proxied GIFs, previews, small renditions) for their originals; lib/originals.ts. */
function findBetterOriginals(options: FindOptions = {}): Promise<FindReport> {
  // A request for particular items waits for the pass under way, then runs.
  const run = () =>
    findOriginals(
      {
        storage: getStorage(),
        // One pace for every read of Reddit (lib/reddit-pace.ts); a pass the person asked for waits out a pause instead of stopping.
        fetch: options.ids || options.force ? redditPacer().asked : redditPacer().background,
        ...(options.ids || options.force ? {} : { paused: () => redditPacer().paused() }),
        perceptualHash: perceptualHashOf,
        loadAttempts: async () => ((await browser.storage.local.get(ORIGINALS_KEY))[ORIGINALS_KEY] as Attempts | undefined) ?? {},
        saveAttempts: (attempts) => platform().storage.set({ [ORIGINALS_KEY]: attempts }),
      },
      options,
    ).then((report) => {
      if (report.replaced > 0) {
        // New files want thumbnails, and the folder copy follows.
        void hashMissing();
        folder.soon(300);
      }
      return report;
    });
  const next = (finding ?? Promise.resolve(undefined)).catch(() => undefined).then(run);
  const tracked: Promise<FindReport> = next.finally(() => {
    if (finding === tracked) finding = undefined;
  });
  finding = tracked;
  return tracked;
}

/** When the last pass nobody asked for started: the worker restarts often, the passes do not. */
const ORIGINALS_PASS_KEY = "gonnakeepthis:originals-pass";
const ORIGINALS_EVERY_MS = 30 * 60_000;
async function findBetterOriginalsNow(): Promise<void> {
  const last = Number((await browser.storage.local.get(ORIGINALS_PASS_KEY))[ORIGINALS_PASS_KEY] ?? 0);
  if (Date.now() - last < ORIGINALS_EVERY_MS) return;
  await browser.storage.local.set({ [ORIGINALS_PASS_KEY]: Date.now() });
  await findBetterOriginals();
}

/** A copy of every kept picture as a file under Downloads (lib/folder-mirror.ts). */
const folder = new FolderMirror({
  library: getStorage,
  downloads: () => platform().files.downloads(),
  directory: folderForPass,
  local: platform().storage,
  // Long waits (library.json's calm rewrite) outlive a sleeping worker only as an alarm.
  later: (ms) => (ms > 60_000 ? void browser.alarms.create(FOLDER_ALARM, { delayInMinutes: ms / 60_000 }) : folder.soon(ms)),
  show: (id) => platform().files.show(id),
  alarms: browser.alarms,
});

/** Every new item gets a thumbnail, a variant hash and, when the user asked for it, AI tags. */
async function afterSave(id: string) {
  void hashMissing();
  folder.soon(300);
  void syncSoon().catch(console.warn);
  await maybeAutoEnrich(id).catch(console.warn);
}

/** The toolbar button: `action` in MV3, `browserAction` in Firefox's MV2. */
const SIDEBAR_COMMAND = "open-sidebar";
function openSidePanel(tab: { windowId?: number } | undefined) {
  const panel = (browser as unknown as { sidePanel?: { open(o: { windowId: number }): Promise<void> } }).sidePanel;
  if (panel && tab?.windowId !== undefined) void panel.open({ windowId: tab.windowId }).catch(console.warn);
}

const toolbarButton = () => browser.action ?? (browser as unknown as { browserAction: typeof browser.action }).browserAction;

/** Reddit saved posts, brought in in the background (lib/reddit-import.ts). */
const redditImport = new RedditImport({
  storage: getStorage,
  local: platform().storage,
  seen: importSeen,
  removed: removedPictures,
  // In the one line of Reddit reads (lib/reddit-pace.ts): what the person started waits out a slow-down.
  fetch: redditPacer().asked,
  paused: () => redditPacer().paused(),
  // Long waits (Reddit asking to slow down) in short steps with a browser call
  // between, so the worker is not put to sleep halfway.
  sleep: async (ms, signal) => {
    for (let left = ms; left > 0 && !signal?.aborted; left -= 10_000) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(left, 10_000)));
      await browser.runtime.getPlatformInfo().catch(() => undefined);
    }
  },
  arrived: () => {
    void hashMissing();
    folder.soon(300);
    void syncSoon().catch(console.warn);
  },
  badge: (text) => {
    const badge = toolbarButton();
    void badge.setBadgeText({ text }).catch(() => undefined);
  },
});

/** A tick or a bang on the toolbar button: the answer on pages where no script can show one. */
/** Proof instead of "saved": where a new keep is now and where it is going, from the user's own setup. */
async function placesLine(): Promise<string> {
  const got = await platform().storage.get(FOLDER_KEY);
  const folderSettings = parseFolderSettings(got[FOLDER_KEY]);
  const sync = await loadSyncSettings();
  const parts = ["On this device"];
  if (folderSettings.enabled) parts.push(`copying to ${folderWhere(folderSettings)}`);
  if (sync.enabled) parts.push(`to ${leavesTo(sync)} within a minute`);
  return parts.length > 1 ? `${parts.join(", ")}.` : "In your library, on this device.";
}

/** The host a keep came from, for the activity list ("reddit.com"). */
function siteOf(url: string | undefined): { site?: string } {
  const site = hostOf(url);
  return site ? { site } : {};
}

function flashBadge(tabId: number | undefined, ok: boolean) {
  if (tabId === undefined) return;
  const badge = toolbarButton();
  void badge.setBadgeBackgroundColor({ color: ok ? "#c5f82a" : "#ff3d8b", tabId }).catch(() => undefined);
  void badge.setBadgeText({ text: ok ? "✓" : "!", tabId }).catch(() => undefined);
  setTimeout(() => void badge.setBadgeText({ text: "", tabId }).catch(() => undefined), 4000);
}

/** The browser and a page can both catch one shortcut press (lib/shortcut-keys.ts). */
const onceForTab = runCommandOnce();

let keptIndex: KeptIndex | undefined;
/** Which pictures are kept, by address, for the Keep button's Kept state (lib/kept.ts). */
const kept = () => {
  if (!keptIndex) {
    const index = new KeptIndex(getStorage(), browser.storage.local as never);
    onLibraryChange((change) => void index.changed(change).catch(console.warn));
    keptIndex = index;
  }
  return keptIndex;
};

/** Seen lately: reactions scrolled past, held on this device for a second chance (lib/seen). */
let seenStore: SeenStore | undefined;
const seen = () => (seenStore ??= new SeenStore({ local: browser.storage.local as never, kept: async (urls) => !!(await kept().lookup(urls.slice(0, 8))) }));

/** The x on a Kept sticker (lib/unkeep.ts). */
const unkeeper = new Unkeeper(getStorage, removedPictures);
const unkeepRoute = route({
  from: ["content-script"],
  parse: (m) => UnkeepRequestSchema.parse(m),
  handle: async (request, sender) => {
    const undo = request.type === UNKEEP_UNDO_MESSAGE;
    const reply = undo ? await unkeeper.undo(request.id) : await unkeeper.unkeep(request.id);
    // A private window remembers nothing by itself: no diary line (see fromPrivate below).
    if (reply.ok && !fromPrivate(sender)) void record({ kind: "library", action: undo ? "undo" : "delete", count: 1 });
    return reply;
  },
});

/**
 * Private windows (where the person let the add-on run): it does what it is
 * asked there, a keep or a send, and remembers nothing by itself: no use in
 * Recent, no "sent here", no diary line, no seen pool (lib/seen/watch.ts).
 */
const fromPrivate = (sender: unknown): boolean => (sender as { tab?: { incognito?: boolean } } | undefined)?.tab?.incognito === true;

const pickerRoute = route({
  // The in-page picker, and the popup and sidebar (ui/Finder.tsx).
  from: ["content-script", "extension-page"],
  parse: (m) => PickerRequestSchema.parse(m) as PickerRequest,
  handle: (request, sender) => {
    // Only the popup and sidebar say they are; a web page's picker is the picker.
    if (request.type === "gonnakeepthis/picker-used" && request.surface && (sender as { tab?: unknown } | undefined)?.tab) delete request.surface;
    if (request.type === "gonnakeepthis/picker-used" && fromPrivate(sender)) return { ok: true };
    return pickerBackend().handle(request);
  },
});

let picker: PickerBackend | undefined;
const pickerBackend = () => (picker ??= makePicker());

/** The picker over the own library, or, with shelves (lib/extras/types.ts ShelfExtras.picker), over it and every shelf as one. */
function makePicker(): PickerBackend {
  const shelves = extras.shelves?.picker?.();
  const library = shelves?.library ?? getStorage();
  return new PickerBackend(
    library,
    browserPickerImages({ videoFrames: offscreenVideoFrames }, library),
    undefined,
    async () => (await loadSavingSettings()).keepWhenUsed,
    {
      // Parked (lib/parked.ts): the picker keeps its plain order; the stored switch is left as it is.
      enabled: async () => !isParked("suggestions") && (await loadSuggestSettings()).enabled,
      picked: (suggestedRank, plainRank) => notePick(suggestedRank, plainRank),
    },
    { record: (entry) => record(entry), keepWords: diaryKeepsWords },
    shelves?.scopes,
    sentHereStore(platform().storage),
    storedOrder(),
    async () => readingAiHere(await loadAiSettings()),
  );
}

/** The website's page for someone who removed the add-on. */
const REMOVED_PAGE = "https://gonnakeepthis.dev/removed";

/** The daily snapshot of the library's shape, for the diary. */
const SNAPSHOT_ALARM = "gonnakeepthis-diary-snapshot";

/** Recently removed forgets what is over 30 days old; files no record points at go (lib/orphan-sweep.ts). */
async function keepTidy(): Promise<void> {
  await libraryTrash()
    .prune()
    .catch((e: unknown) => logFailure("trash", e));
  await sweepOrphans(getStorage()).catch((e: unknown) => logFailure("orphans", e));
}
const FOLDER_ALARM = "gonnakeepthis-folder-later";
async function snapshotIfDue(force = false) {
  const last = await diaryStore().latest("snapshot").catch(() => undefined);
  if (!force && last && Date.now() - Date.parse(last.at) < 20 * 3600e3) return;
  const entry = librarySnapshot(await getStorage().listCaptures(), new Date());
  const { at: _at, ...rest } = entry;
  await record(rest as never);
}

/** One diary entry per switch that changed. */
async function recordSwitch(what: "keep-buttons" | "suggestions" | "diary" | "sync" | "folder-copy", before: unknown, after: unknown) {
  const flag = (v: unknown, key: string) => (v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined);
  if (what === "sync" || what === "folder-copy") {
    // Off when unset: both default to off.
    const was = flag(before, "enabled") === true;
    const now = flag(after, "enabled") === true;
    const preset = flag(after, "preset");
    if (was !== now) await record({ kind: "switch", what, on: now, ...(what === "sync" && now && typeof preset === "string" ? { value: preset.slice(0, 80) } : {}) });
    return;
  }
  if (what === "keep-buttons") {
    const a = parseOverlay(before);
    const b = parseOverlay(after);
    if (a.enabled !== b.enabled) await record({ kind: "switch", what, on: b.enabled, scope: "all" });
    for (const site of b.hiddenOn.filter((x) => !a.hiddenOn.includes(x))) await record({ kind: "switch", what, on: false, scope: "site", site });
    for (const site of a.hiddenOn.filter((x) => !b.hiddenOn.includes(x))) await record({ kind: "switch", what, on: true, scope: "site", site });
    return;
  }
  const was = flag(before, "enabled");
  const now = flag(after, "enabled");
  if (typeof now === "boolean" && now !== was) await record({ kind: "switch", what, on: now });
  // Unset counts as off: writing the defaults down is not a flip.
  if (what === "diary" && (flag(after, "searchWords") === true) !== (flag(before, "searchWords") === true))
    await record({ kind: "switch", what: "search-words", on: flag(after, "searchWords") === true });
}

/** Install, update or browser start, with the library size then: a temporary add-on losing its library shows up here. */
let lifecycleQueue: Promise<void> = Promise.resolve();
function lifecycle(what: "install" | "update" | "browser-update" | "startup") {
  // One at a time, so a burst of reloads compares each event with the one written before it.
  lifecycleQueue = lifecycleQueue.then(() => lifecycleNow(what)).catch(console.warn);
  return lifecycleQueue;
}
async function lifecycleNow(what: "install" | "update" | "browser-update" | "startup") {
  const items = await getStorage().listCaptures().then((l) => l.length).catch(() => undefined);
  const install = await installType();
  const entry = {
    kind: "lifecycle" as const,
    what,
    version: browser.runtime.getManifest().version,
    ...(install ? { installType: install } : {}),
    browser: import.meta.env.BROWSER,
    ...(items === undefined ? {} : { items }),
  };
  const last = await diaryStore().latest("lifecycle").catch(() => undefined);
  if (repeatsLifecycle(last as never, entry, new Date())) return;
  await record(entry);
}

export default defineBackground(() => {
  // Uncaught errors in the worker go to this device's problem log (Control Center, Help).
  watchUncaught("background");
  // MV3 suspends this worker when idle, so nothing may rely on in-memory
  // state: the enrichment queue lives in IndexedDB and is drained on every
  // wake-up below.

  // One validated entry point for every message; see lib/router.ts.
  // Returning the promise keeps the message channel open until the work ends.
  const routes: Routes = {
    // "On all my devices" / "Only this device" for a setting or key, from the settings page.
    // Here, in the worker, so it queues behind the settings watch instead of racing it.
    [SETTING_SCOPE_MESSAGE]: route({
      from: ["extension-page"],
      parse: (m) => SettingScopeSchema.parse(m),
      handle: async ({ ids, here }) => {
        const env = await browserSettingsEnv();
        await noteSettingChanges(env);
        for (const id of ids) await setOnlyHere(env.area, id, here);
        void syncSoon();
        return { ok: true };
      },
    }),
    // "Show" on a page's Kept! sticker opens the library on that item, next to the page.
    [OPEN_ITEM_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => OpenItemSchema.parse(m),
      handle: async ({ id }, sender) => {
        const tab = (sender as { tab?: { index?: number } } | undefined)?.tab;
        await browser.tabs.create({ url: browser.runtime.getURL(`/library.html?item=${encodeURIComponent(id)}` as "/library.html"), ...(tab?.index !== undefined ? { index: tab.index + 1 } : {}) });
        return { ok: true };
      },
    }),
    // An empty picker's two buttons: somewhere to keep from, or the library's import, next to the page.
    [PICKER_START_MESSAGE]: route({
      // Pages' pickers, and the welcome page's own.
      from: ["content-script", "extension-page"],
      parse: (m) => PickerStartSchema.parse(m),
      handle: async ({ where }, sender) => {
        const tab = (sender as { tab?: { id?: number; index?: number; windowId?: number } } | undefined)?.tab;
        const url =
          where === "keep"
            ? START_PAGES.keep
            : browser.runtime.getURL((where === "sites" ? "/options.html#sites" : START_PAGES.import) as "/library.html");
        await browser.tabs.create({
          url,
          ...(tab?.index !== undefined ? { index: tab.index + 1 } : {}),
          ...(tab?.windowId !== undefined ? { windowId: tab.windowId } : {}),
          ...(tab?.id !== undefined ? { openerTabId: tab.id } : {}),
        });
        return { ok: true };
      },
    }),
    // The GIF sticker on Reddit videos opens the maker in a tab next to the page.
    [OPEN_MAKER_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => OpenMakerSchema.parse(m),
      handle: async ({ url, atMs }, sender) => {
        const q = new URLSearchParams({ url, ...(atMs ? { at: String(atMs) } : {}) });
        const tab = (sender as { tab?: { index?: number } } | undefined)?.tab;
        await browser.tabs.create({ url: browser.runtime.getURL(`/maker.html?${q}` as "/maker.html"), ...(tab?.index !== undefined ? { index: tab.index + 1 } : {}) });
        return { ok: true };
      },
    }),
    // A frame from a video playing in a page (lib/video-page.ts): kept as a made still that remembers the video and the second.
    [VIDEO_FRAME_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => VideoFrameSchema.parse(m),
      handle: async (frame, sender) => {
        const file = blobFromDataUrl(frame.data);
        const { source, context } = takeSource(frame, frame.atMs);
        const result = await underWay(keepMade(getStorage(), { gif: file, recipe: frameRecipe(frame.atMs, frame.width), source, context }));
        if (result.status === "saved") {
          if (!fromPrivate(sender)) void recordActivity(browser.storage.local, { kind: "kept", ids: [result.id], ...siteOf(source.permalink) }).catch(console.warn);
          await afterSave(result.id);
        }
        return { ok: true, id: result.id, status: result.status };
      },
    }),
    // A recorded bit of a video: handed to the maker, which opens next to the page.
    [VIDEO_CLIP_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => VideoClipSchema.parse(m),
      handle: async (clip, sender) => {
        if (clip.endMs <= clip.startMs) return { ok: false, error: "That bit has no length." };
        const blob = blobFromDataUrl(clip.data);
        const id = await handClip({ blob, page: clip.page, startMs: clip.startMs, endMs: clip.endMs, ...(clip.title ? { title: clip.title } : {}), ...(clip.channel ? { channel: clip.channel } : {}) });
        const tab = (sender as { tab?: { index?: number } } | undefined)?.tab;
        await browser.tabs.create({ url: browser.runtime.getURL(`/maker.html?clip=${id}` as "/maker.html"), ...(tab?.index !== undefined ? { index: tab.index + 1 } : {}) });
        return { ok: true };
      },
    }),
    // "Keep and ✂ on YouTube players?": YouTube's row under Sites, where one tick asks the browser.
    [VIDEO_OFFER_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => VideoOfferSchema.parse(m),
      handle: async () => {
        await browser.tabs.create({ url: browser.runtime.getURL("/options.html#sites" as "/options.html") });
        return { ok: true };
      },
    }),
    // The GIF maker keeps its GIF from its own page; the worker then does what follows every keep.
    [MADE_SAVED_MESSAGE]: route({
      from: ["extension-page"],
      parse: (m) => MadeSavedSchema.parse(m),
      handle: async ({ id }) => {
        await afterSave(id);
        return { ok: true };
      },
    }),
    "gonnakeepthis/save": route({
      from: ["content-script", "extension-page"],
      parse: (m) => SaveRequestSchema.parse(m),
      handle: async (request, sender) => {
        const saving = await loadSavingSettings();
        const response = await underWay(handleSave(request, getStorage(), fetch, {
          store: saving.store,
          derive: async (capture, file) => {
            const storage = getStorage();
            await deriveFromFile(storage, capture, file, await storage.thumbnailHashes(), { videoFrames: offscreenVideoFrames });
          },
        }));
        if (response.ok) await kept().remember(request.seenUrl, response.id).catch(console.warn);
        // A keep is the pool's answer for that picture, wherever it was made.
        if (response.ok && !fromPrivate(sender)) {
          const fromLibrary = sender.url?.startsWith(browser.runtime.getURL("/")) === true;
          void seen().keptOnPage([request.seenUrl, request.source.originalMediaUrl], fromLibrary ? "kept-pool" : "kept-page").catch(console.warn);
        }
        void getStorage()
          .getCapture(response.ok ? response.id : "")
          .catch(() => undefined)
          .then((capture) => (fromPrivate(sender) ? undefined : record(keepEntry(request.via ?? "button", request, response, capture))));
        if (response.ok && response.status === "saved") {
          if (!fromPrivate(sender)) void recordActivity(browser.storage.local, { kind: "kept", ids: [response.id], ...siteOf(request.source.permalink) }).catch(console.warn);
          await afterSave(response.id);
          const hint = await firstKeep().catch(() => undefined);
          if (hint) return { ...response, hint };
        }
        return response;
      },
    }),
    [KEPT_MESSAGE]: route({
      from: ["content-script", "extension-page"],
      parse: (m) => KeptRequestSchema.parse(m),
      handle: async (request) => {
        const id = await kept().lookup(request.urls);
        return id ? { id } : {};
      },
    }),
    [SEEN_MESSAGE]: route({
      // Pages report what was on screen; the library keeps, passes over and clears.
      from: ["content-script", "extension-page"],
      parse: (m) => SeenRequestSchema.parse(m),
      handle: (request, sender) => {
        // A page's script only ever reports; the rest belongs to the product's own pages.
        const ours = sender.url?.startsWith(browser.runtime.getURL("/")) === true;
        if (!ours && request.op !== "observe") return Promise.resolve({ ok: false as const, error: "not from a page" });
        return seen().handle(request);
      },
    }),
    [UNKEEP_MESSAGE]: unkeepRoute,
    [UNKEEP_UNDO_MESSAGE]: unkeepRoute,
    "gonnakeepthis/picker-search": pickerRoute,
    "gonnakeepthis/picker-file": pickerRoute,
    "gonnakeepthis/picker-used": pickerRoute,
    "gonnakeepthis/picker-around": pickerRoute,
    [PICKER_COPY_MESSAGE]: route({
      from: ["content-script", "extension-page"],
      parse: (m) => PickerCopySchema.parse(m),
      handle: async ({ id }) => {
        const clip = (browser as unknown as { clipboard?: { setImageData(data: ArrayBuffer, type: "png"): Promise<void> } }).clipboard;
        if (!clip) return { ok: false, error: "no clipboard API here" };
        const file = await pickerBackend().file({ type: "gonnakeepthis/picker-file", id, as: "png" });
        if (!file.ok) return file;
        const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
        await clip.setImageData(bytes.buffer, "png");
        return { ok: true };
      },
    }),
    "gonnakeepthis/enrich": route({
      from: ["extension-page"],
      handle: async (m: EnrichRequest) => {
        const response = await handleEnrichRequest(m);
        // Asked for by hand (Ask AI on an item, Tag everything in Settings): the diary sees AI tagging used.
        if (response.ok)
          void record({ kind: "library", action: "ai-tag", count: response.queued, value: m.ids === "all-unenriched" ? "all" : m.force ? "again" : "some" });
        return response;
      },
    }),
    "gonnakeepthis/enrich-status": route({ from: ["extension-page"], handle: () => enrichStatus() }),
    // After the person let Chrome fetch its model: check it now and start tagging.
    [OWN_MODEL_CHECK_MESSAGE]: route({
      from: ["extension-page"],
      handle: async () => {
        const own = await checkOwnModelHere({ force: true });
        void drainEnrichmentQueue();
        return own;
      },
    }),
    "gonnakeepthis/hash-missing": route({ from: ["extension-page"], handle: () => hashMissing() }),
    [REDDIT_CHECK_MESSAGE]: route({ from: ["extension-page"], handle: () => redditImport.check() }),
    [REDDIT_START_MESSAGE]: route({
      from: ["extension-page"],
      // links: permalinks from Reddit's data request (saved_posts.csv), past the saved list's 1,000.
      // again: the person asked to bring back what they removed.
      parse: (m) => z.object({ links: z.array(z.url()).max(50_000).optional(), again: z.boolean().optional() }).parse(m),
      handle: ({ links, again }) => redditImport.start(links, again),
    }),
    [REDDIT_STOP_MESSAGE]: route({ from: ["extension-page"], handle: () => redditImport.stop() }),
    [REDDIT_FOLLOW_MESSAGE]: route({ from: ["extension-page"], handle: () => redditImport.follow(FOLLOW_OPEN_MS) }),
    // A page in a Firefox private window asks whether the worker is private too (lib/private-window.ts).
    [PRIVATE_WHERE_MESSAGE]: route({
      from: ["extension-page"],
      handle: () => (browser as { extension?: { inIncognitoContext?: boolean } }).extension?.inIncognitoContext === true,
    }),
    // ...and to open itself in a normal window, where the library is.
    [OPEN_NORMAL_MESSAGE]: route({
      from: ["extension-page"],
      parse: (m) => z.object({ path: z.string().regex(/^\/[a-z-]+\.html(?:[?#].*)?$/) }).parse(m),
      handle: async ({ path }) => {
        const url = browser.runtime.getURL(path as "/library.html");
        const normal = (await browser.windows.getAll({ windowTypes: ["normal"] })).filter((w) => !w.incognito);
        const target = normal.find((w) => w.focused) ?? normal[0];
        if (target?.id === undefined) await browser.windows.create({ url, incognito: false });
        else {
          await browser.tabs.create({ windowId: target.id, url });
          await browser.windows.update(target.id, { focused: true });
        }
        return true;
      },
    }),
    [FIND_ORIGINALS_MESSAGE]: route({
      from: ["extension-page"],
      parse: (m) => FindOriginalsSchema.parse(m),
      handle: (request) => findBetterOriginals({ ...(request.ids ? { ids: request.ids } : {}), force: !!request.force }),
    }),
    // The overlay shows the keyboard shortcut on the button; content scripts cannot read commands.
    [SHORTCUTS_MESSAGE]: route({
      from: ["content-script", "extension-page"],
      handle: async (): Promise<ShortcutsReply> => {
        const commands = await browser.commands.getAll();
        const all = Object.fromEntries(commands.filter((c) => c.name).map((c) => [c.name!, c.shortcut ?? ""]));
        return { keep: all[KEEP_FOCUSED_COMMAND] ?? "", all };
      },
    }),
    // A shortcut the page caught before the browser could (lib/shortcut-keys.ts).
    [RUN_COMMAND_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => {
        const command = (m as { command?: unknown }).command;
        if (!PAGE_COMMANDS.includes(command as PageCommand)) throw new Error("unknown command");
        return command as PageCommand;
      },
      handle: (command, sender) => {
        const tab = sender.tab as { id?: number; url?: string } | undefined;
        if (tab?.id === undefined) return false;
        runCommand(command, tab, "page-key");
        return true;
      },
    }),
    // The picker's sessions and problems from web pages; everything else is written by extension contexts.
    [DIARY_MESSAGE]: route({
      from: ["content-script"],
      parse: (m) => ContentDiaryEvent.parse({ at: new Date().toISOString(), ...(m as { event?: object }).event }),
      handle: async (event, sender) => {
        if (fromPrivate(sender)) return true;
        const { at: _at, ...entry } = event;
        await record(entry as never);
        return true;
      },
    }),
    [FOLDER_MIRROR_MESSAGE]: route({
      from: ["extension-page"],
      parse: (m) => z.object({ type: z.literal(FOLDER_MIRROR_MESSAGE), force: z.boolean().optional() }).parse(m),
      handle: (request) => folder.run({ force: !!request.force }),
    }),
    [FOLDER_SHOW_MESSAGE]: route({ from: ["extension-page"], parse: (m) => FolderShowRequest.parse(m), handle: (r) => folder.show(r.contentHash) }),
    "gonnakeepthis/sync-now": route({ from: ["extension-page"], handle: () => runSync() }),
    // A page changed the library (unkeep, tags, an edit): it goes out like a keep does.
    [SYNC_SOON_MESSAGE]: route({ from: ["extension-page"], handle: () => libraryChangedHere().then(() => ({ ok: true })) }),
  };
  browser.runtime.onMessage.addListener(
    createRouter(routes, {
      extensionId: browser.runtime.id,
      extensionUrl: browser.runtime.getURL("/"),
      onRejected: (type, reason) => console.warn("GonnaKeepThis: rejected", type, reason),
    }),
  );
  // A build's extras (lib/extras) add their routes and alarms here; the router reads `routes` at each message.
  const extraAlarms = new Map<string, () => void | Promise<void>>();
  browser.alarms.onAlarm.addListener((alarm) => {
    const run = extraAlarms.get(alarm.name);
    if (run) void Promise.resolve().then(run).catch((e: unknown) => console.warn("GonnaKeepThis: alarm", alarm.name, e));
  });
  void Promise.resolve()
    .then(() =>
      extras.background?.start?.({
        platform: platform(),
        addRoutes: (more) => Object.assign(routes, more),
        onAlarm: (name, run) => extraAlarms.set(name, run),
        sync: () => runSync(),
      }),
    )
    .catch((e: unknown) => console.warn("GonnaKeepThis: extras", e));

  // The toolbar popup and the sidebar, opened and closed, for the diary.
  watchFinders(browser.runtime.onConnect as never, browser.runtime.getURL("/"), record);

  registerSync();

  // The picker keeps the library it read; every write, from any context, updates it.
  onLibraryChange((change) => picker?.libraryChanged(change));
  // The folder copy follows the library, whichever context changed it, and
  // catches up on every wake-up for changes made while the worker slept.
  onLibraryChange(() => folder.soon());
  // Synced arrivals, imports, saves: read their words once things settle. Its own writes find nothing left to read.
  onLibraryChange((change) => change.kind !== "delete" && textReader.soon(10_000));
  // Changes made in the worker itself (AI tags, a keep) and in pages while it is awake.
  onLibraryChange(() => void libraryChangedHere().catch(console.warn));
  platform().permissions.onAdded(() => folder.soon(300));
  // Downloads taken back: the bubble is shown again while that is still allowed.
  browser.permissions.onRemoved.addListener(() => void folder.bubbleOn());
  platform().storage.watch([FOLDER_KEY], (changes) => {
    const before = parseFolderSettings(changes[FOLDER_KEY]!.oldValue);
    const after = parseFolderSettings(changes[FOLDER_KEY]!.newValue);
    // Switched off: the download bubble comes back at once, not after the running pass notices.
    if (!after.enabled) void folder.bubbleOn();
    // A new folder starts empty; what is in the old one stays there.
    if (before.folder !== after.folder || before.directoryName !== after.directoryName) void folder.forget().then(() => folder.soon(300));
    else folder.soon(300);
  });
  folder.soon(3000);
  // A worker stopped in the middle of a pass would leave Chrome's download bubble off (FOLDER_BUBBLE_ALARM wakes such a worker).
  void platform().files.downloads()?.setUiOptions?.({ enabled: true }).catch(() => undefined);

  // Opt-in sites: registrations follow the user's choice and the browser's grants.
  const resyncSites = () => void syncSiteScripts(browser as never).catch((e: unknown) => console.warn("GonnaKeepThis: site scripts", e));
  resyncSites();
  browser.permissions.onAdded.addListener(resyncSites);
  browser.permissions.onRemoved.addListener(resyncSites);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SITES_KEY in changes) resyncSites();
  });

  // Removing the extension erases the library inside the browser: afterwards a
  // plain page on the website says so and how a copy brings it back. The address
  // carries nothing about the person; a build's extras may name a page of their own. Not for test builds, which come and go all day.
  void platform()
    .system.installType()
    .then((type) => (type === "development" ? undefined : browser.runtime.setUninstallURL(extras.background?.uninstallUrl ?? REMOVED_PAGE)))
    .catch((e: unknown) => console.warn("GonnaKeepThis: uninstall page", e));

  // Once per browser: comment pictures that took their post's NSFW mark lose it (lib/nsfw-inherited.ts).
  // With sync on it waits for the first sync (sync-runner), so a mark set by hand on another browser is in first.
  void loadSyncSettings()
    .then((sync) => (sync.enabled ? undefined : clearInheritedNsfw(getStorage(), browser.storage.local)))
    .catch((e: unknown) => console.warn("GonnaKeepThis: NSFW marks", e));

  // First install: the tour, once.
  browser.runtime.onInstalled.addListener(({ reason: why, previousVersion }) => {
    // Firefox says "browser_update" where Chrome says "chrome_update".
    const reason = why as string;
    // A new release: the library says what changed, once (lib/what-changed.ts).
    const version = browser.runtime.getManifest().version;
    if (reason === "update" && isNewRelease(previousVersion, version))
      void browser.storage.local.set({ [UPDATED_KEY]: { version, from: previousVersion!, at: new Date().toISOString() } satisfies Updated }).catch(console.warn);
    // A temporary Firefox add-on is installed again on every browser start:
    // the tour only for a library that is really new.
    if (reason === "install")
      void getStorage()
        .listCaptures()
        .then((list) => list.length === 0)
        .catch(() => true)
        .then((fresh) => {
          if (fresh) void browser.tabs.create({ url: browser.runtime.getURL("/welcome.html") });
        });
    // Tabs open from before this copy get their Keep buttons now, not at their next reload (lib/reinject.ts).
    if (reason === "install" || reason === "update")
      void activeSites(browser as never)
        .then((sites) => reinjectOpenTabs(browser as never, [{ file: REDDIT_SCRIPT, matches: REDDIT_MATCHES }, ...sites.map((s) => ({ file: s.script, matches: s.matches }))]))
        .catch((e: unknown) => console.warn("GonnaKeepThis: open tabs", e));
    const what = reason === "install" ? "install" : reason === "update" ? "update" : reason === "browser_update" || reason === "chrome_update" ? "browser-update" : undefined;
    if (what) void lifecycle(what);
  });
  browser.runtime.onStartup.addListener(() => void lifecycle("startup"));

  // Switches flipped anywhere (Settings, the toolbar menu, a shortcut, the x on a sticker), for the diary.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [key, what] of [
      [OVERLAY_KEY, "keep-buttons"],
      [SUGGEST_KEY, "suggestions"],
      [DIARY_KEY, "diary"],
      [REMOTE_SETTINGS_KEY, "sync"],
      [FOLDER_KEY, "folder-copy"],
    ] as const) {
      const change = changes[key];
      if (change) void recordSwitch(what, change.oldValue, change.newValue);
    }
  });

  // A new version waits for the work under way (lib/update-wait.ts). The listener is
  // registered at every start, which is what makes the browser wait for runtime.reload().
  const updates = new UpdateWaiter({
    busy: () => [
      ...(syncRunning() ? ["sync"] : []),
      ...(redditImport.busy ? ["reddit-import"] : []),
      ...(keepsUnderWay > 0 ? ["keep"] : []),
      ...(enrichRunning() ? ["tagging"] : []),
      ...(finding ? ["originals"] : []),
      ...(folder.running ? ["folder"] : []),
    ],
    // The pages holding work answer; the rest stay silent (no page at all: the question finds nobody).
    pages: async () => {
      const answer = await browser.runtime.sendMessage({ type: UPDATE_ASK_MESSAGE }).catch(() => undefined);
      return Array.isArray(answer) ? answer.filter((w): w is string => typeof w === "string") : [];
    },
    reload: () => browser.runtime.reload(),
    alarms: browser.alarms as never,
    load: async () => (await browser.storage.local.get(UPDATE_PENDING_KEY))[UPDATE_PENDING_KEY] as UpdatePending | undefined,
    save: (pending) => (pending ? browser.storage.local.set({ [UPDATE_PENDING_KEY]: pending }) : browser.storage.local.remove(UPDATE_PENDING_KEY)),
    version: browser.runtime.getManifest().version,
  });
  browser.runtime.onUpdateAvailable.addListener((details) => void updates.available(details.version).catch(console.warn));
  // A page let go of its work: the update may go now. Not answered (undefined), so other listeners are not in the way.
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if ((message as { type?: unknown } | undefined)?.type === UPDATE_RELEASED_MESSAGE && sender.url?.startsWith(browser.runtime.getURL("/"))) void updates.check().catch(console.warn);
    return undefined;
  });
  void updates.check().catch(console.warn);

  // Reads of Reddit made in a Reddit tab or the maker take their place in the one line, and say what Reddit answered (lib/reddit-pace-page.ts).
  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id) return undefined;
    const m = message as { type?: unknown; status?: unknown; headers?: unknown } | undefined;
    if (m?.type === REDDIT_TURN_MESSAGE) return redditPacer().turn();
    if (m?.type === REDDIT_HEARD_MESSAGE && typeof m.status === "number") {
      const headers = Object.fromEntries(Object.entries((m.headers ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
      void redditPacer().heard({ status: m.status, headers }).catch(console.warn);
    }
    return undefined;
  });

  // Created only when missing (lib/alarms.ts): re-created at every start, a one-minute delay woke the worker every minute.
  void keepAlarm(browser.alarms, SNAPSHOT_ALARM, { periodInMinutes: 6 * 60, delayInMinutes: 1 });
  // New Reddit saves: a look every hour asks Reddit only when it is on and three hours have passed.
  void keepAlarm(browser.alarms, REDDIT_FOLLOW_ALARM, { periodInMinutes: 60, delayInMinutes: 5 });

  // The browser's own model (Chrome): looked for now and then, never downloaded (lib/own-model.ts).
  const ownModelPass = () => void checkOwnModelHere().then(() => drainEnrichmentQueue(), console.warn);
  if ((globalThis as { chrome?: { offscreen?: unknown } }).chrome?.offscreen) {
    void keepAlarm(browser.alarms, OWN_MODEL_ALARM, { periodInMinutes: 60, delayInMinutes: 60 });
    // Not at once: a wake-up is often the picker's shortcut.
    setTimeout(ownModelPass, 10_000);
  }

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === OWN_MODEL_ALARM) ownModelPass();
    if (alarm.name === UPDATE_ALARM) void updates.check().catch(console.warn);
    if (alarm.name === ENRICH_ALARM) void drainEnrichmentQueue();
    if (alarm.name === REDDIT_FOLLOW_ALARM) void redditImport.follow().catch(console.warn);
    if (alarm.name === FOLDER_ALARM) folder.soon(300);
    // A worker stopped while the bubble was hidden showed it at start (above); one still awake shows it unless a pass still hides it.
    if (alarm.name === FOLDER_BUBBLE_ALARM) void folder.bubbleAlarm();
    if (alarm.name === SNAPSHOT_ALARM) {
      void snapshotIfDue().catch(console.warn);
      void keepTidy();
      void findBetterOriginalsNow().catch((e: unknown) => logFailure("originals", e));
      folder.soon();
    }
  });

  // Picks up jobs left behind by a previous worker that was suspended mid-run.
  void drainEnrichmentQueue();
  // Not at once: a wake-up is often the picker's shortcut, and this pass reads the whole library.
  setTimeout(() => void hashMissing(), 3000);
  setTimeout(() => void findBetterOriginalsNow().catch((e: unknown) => logFailure("originals", e)), 20_000);
  setTimeout(() => void keepTidy(), 60_000);

  // The quick picker's shortcut; users can rebind it in the browser's shortcut settings.
  browser.commands.onCommand.addListener((command, tab) => runCommand(command, tab, "shortcut"));
  // Also hoisted for the run-command route above, which runs before this line on a message.
  function runCommand(command: string, tab: { id?: number; url?: string; windowId?: number } | undefined, via: "shortcut" | "page-key") {
    onceForTab(command, tab?.id, () => runCommandNow(command, tab, via));
  }
  function runCommandNow(command: string, tab: { id?: number; url?: string; windowId?: number } | undefined, via: "shortcut" | "page-key") {
    // One handler per command, looked up by name: a statement can't leak into another command's branch.
    dispatchCommand(command, tab, {
      [PICKER_COMMAND]: (t) => void openPicker(t, via),
      // Chrome: the side panel opens from the command's own gesture. Firefox uses _execute_sidebar_action.
      [SIDEBAR_COMMAND]: (t) => openSidePanel(t),
      ...switchCommands(platform().storage),
      // Keyboard keep: the tab's overlay keeps what its button shows for (lib/overlay.ts).
      [KEEP_FOCUSED_COMMAND]: (t) => {
        if (t?.id === undefined) return;
        const id = t.id;
        void browser.tabs.sendMessage(id, { type: KEEP_FOCUSED_MESSAGE }).catch(async () => {
          // No Keep buttons in this tab: a playing video's frame, if there is one (the key gave activeTab).
          const here = videoTakesOffered() ? await videoInTab(browser as never, t) : undefined;
          if (here?.video) void browser.tabs.sendMessage(id, { type: VIDEO_ACT_MESSAGE, act: "frame" }).catch(() => flashBadge(id, false));
          else flashBadge(id, false);
        });
      },
    });
  }

  async function openPicker(tab: { id?: number; url?: string } | undefined, via: "shortcut" | "page-key" | "menu", frameId?: number) {
    // Read the library while the picker's script is injected and starts.
    pickerBackend().prepare();
    const ours = !tab?.url || tab.url.startsWith(browser.runtime.getURL("/"));
    const how = await openPickerInTab(browser as never, tab, frameId, async (tabId) => {
      if (!ours) return false;
      const reply = (await browser.runtime.sendMessage({ type: PAGE_PICKER_MESSAGE, tabId } satisfies PagePickerMessage)) as { ok?: boolean } | undefined;
      return reply?.ok === true;
    });
    const host = hostOf(tab?.url);
    if (fromPrivate({ tab })) return;
    await record({ kind: "picker-open", via, ...(host ? { host } : {}), ...(how === "library" ? { fallback: true } : {}) });
  }

  // "Keep this" on any picture, video or picture link, on any page.
  const menus = (browser.contextMenus ?? (browser as unknown as { menus: typeof browser.contextMenus }).menus);
  // The Keep-button switches live in the toolbar button's own right-click menu.
  const renderSwitches = () =>
    renderOverlayMenu(menus as never, toolbarContext(browser.runtime.getManifest().manifest_version), browser as never, async () => [
      "reddit",
      ...(await activeSites(browser as never)).filter((s) => (s.kind ?? "keep") === "keep").map((s) => s.id),
    ]).catch((e: unknown) => console.warn("GonnaKeepThis: switches menu", e));
  // "Keep this, not for AI" shows only where a keep would be read: on the pages
  // of the sources switched on, while an AI somewhere else is connected.
  const notForAiPages = async () => {
    const settings = await loadAiSettings();
    return (await readingAiHere(settings)) ? pagesOf(settings.reads) : [];
  };
  let menusBuilt: Promise<unknown> = Promise.resolve();
  /** The pages the menus were last built for; an AI setting that leaves them alone rebuilds nothing. */
  let builtFor: string | undefined;
  const buildMenus = () =>
    (menusBuilt = menusBuilt
      .then(async () => {
        const pages = await notForAiPages().catch(() => []);
        if (builtFor === pages.join(" ")) return;
        builtFor = pages.join(" ");
        try {
          await registerKeepMenus(menus as never, pages);
          registerPickerMenu(menus as never);
          registerMakerMenu(menus as never);
        } catch (e) {
          console.warn("GonnaKeepThis: menus", e);
        }
        await renderSwitches();
      })
      .catch((e: unknown) => console.warn("GonnaKeepThis: menus", e)));
  void buildMenus();
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    // The AI was connected, disconnected, or a source switched: the second line follows.
    if (AI_SETTINGS_KEY in changes) {
      void buildMenus();
      // Tagging may have just been turned on (a key, or the browser's own model again); jobs that
      // waited on a rejected key or an empty account are asked again now, not hours from now.
      void resumeAfterSettingsChange();
    }
    // The extras' AI connection changed (a wait ended, chosen here): the second line and the queue follow.
    else if (extraAiKeys().some((k) => k in changes)) {
      void buildMenus();
      void drainEnrichmentQueue();
    }
    else if (OVERLAY_KEY in changes || SITES_KEY in changes) void renderSwitches();
  });
  // Access to the AI's address may be what was given or taken: the second keep line follows that too.
  browser.permissions.onAdded.addListener(() => void buildMenus().then(renderSwitches));
  browser.permissions.onRemoved.addListener(() => void buildMenus().then(renderSwitches));
  // Teach once: the very first keep says how to find it again, then never again.
  async function firstKeep(): Promise<string | undefined> {
    if (!(await takeHint(browser.storage.local, "first-keep"))) return undefined;
    const commands = await browser.commands.getAll().catch(() => []);
    const picker = commands.find((c) => c.name === PICKER_COMMAND)?.shortcut ?? "";
    return firstKeepHint(picker, navigator.platform.toLowerCase().includes("mac"));
  }
  const onKeepClick = (info: MenuClick, tab?: { id?: number; url?: string }) => {
    if (!isKeepMenu(info.menuItemId)) return undefined;
    const api = browser as unknown as KeepApi;
    // First, before any await: a permission prompt needs this click.
    const access = requestAccessIfNeeded(api, info);
    return underWay(keepFromMenu(info, tab, { api, storage: getStorage(), onSaved: afterSave, firstHint: firstKeep, places: placesLine }, access))
      .then(async (outcome) => {
        flashBadge(tab?.id, outcome.ok);
        const via = info.menuItemId === KEEP_LINK_MENU ? "link-menu" : "menu";
        const capture = outcome.ok ? await getStorage().getCapture(outcome.id).catch(() => undefined) : undefined;
        const quiet = fromPrivate({ tab });
        if (capture && !quiet) await record(keepEntry(via, capture, outcome, capture));
        if (capture && outcome.ok && outcome.status === "saved" && !quiet)
          await recordActivity(browser.storage.local, { kind: "kept", ids: [capture.id], ...siteOf(tab?.url ?? capture.source.permalink) }).catch(console.warn);
        else if (!outcome.ok && !quiet)
          await record({ kind: "keep", via, site: hostOf(tab?.url) ?? "web", from: "page", result: "failed", problem: cleanProblem(outcome.error) });
        // The address right-clicked may be a preview of the original that was saved.
        if (outcome.ok) await kept().remember(info.srcUrl ?? info.linkUrl, outcome.id).catch(console.warn);
        return outcome;
      })
      .catch((e: unknown) => console.warn("GonnaKeepThis: keep", e));
  };
  menus.onClicked.addListener((info, tab) => {
    if (isOverlayMenu(info.menuItemId)) void onOverlayMenuClick(browser as never, info).catch(console.warn);
    else if (info.menuItemId === PICKER_MENU) void openPicker(tab, "menu", info.frameId);
    else if (info.menuItemId === MAKER_MENU) void makeFromMenu(info, tab);
    else void onKeepClick(info as MenuClick, tab);
  });
  /** "Make from this video": a file opens in the maker; a streaming player (YouTube) gets the cut strip right there. */
  async function makeFromMenu(info: { srcUrl?: string; pageUrl?: string; frameUrl?: string }, tab: { id?: number; index?: number; url?: string } | undefined) {
    const href = makerUrlFor(info);
    if (href.includes("unsupported=stream") && videoTakesOffered() && tab?.id !== undefined && !info.frameUrl) {
      const here = await videoInTab(browser as never, tab);
      if (here?.video) {
        await browser.tabs.sendMessage(tab.id, { type: VIDEO_ACT_MESSAGE, act: "cut" }).catch(() => undefined);
        return;
      }
    }
    await browser.tabs.create({ url: browser.runtime.getURL(href as "/maker.html"), ...(tab?.index !== undefined ? { index: tab.index + 1 } : {}) });
  }
  // Playwright cannot open the browser's own context menu; tools/e2e/keep.ts calls this instead. Never in a store build.
  if (!(typeof __GK_STORE__ === "boolean" && __GK_STORE__)) (globalThis as { __gonnakeepthisKeepClick?: typeof onKeepClick }).__gonnakeepthisKeepClick = onKeepClick;

  // The toolbar button opens the popup (entrypoints/popup); this runs only where a browser has no popup.
  toolbarButton().onClicked.addListener(() => {
    void browser.tabs.create({ url: browser.runtime.getURL("/library.html") });
  });

  // "gk" in the address bar searches the library (lib/omnibox.ts). Parked (lib/parked.ts).
  if (!isParked("omnibox")) installOmnibox(browser as never, (text, limit) => pickerBackend().search({ type: "gonnakeepthis/picker-search", text, limit, have: [], session: `omnibox-${Math.floor(Date.now() / 60_000)}` }));
});
