import type { AiSettings, EditEngine, EditModel, ExtraEditModels } from "@gonnakeepthis/ai";
import type { AiProvider, ObjectStore, StorageProvider } from "@gonnakeepthis/core";
import type { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import type { SyncReport } from "@gonnakeepthis/sync";
import type { IndexedDbSyncBaseStore } from "@gonnakeepthis/sync/indexeddb";
import type { ComponentType, ReactNode } from "react";
import type { z } from "zod";
import type { JobId } from "../ai-core/jobs";
import type { AnyFeature, Readiness, Requirement } from "../features/define";
import type { Platform } from "../platform";
import type { Problem } from "../problem";
import type { RemoteSettings, SyncStatus } from "../remote-settings";
import type { Routes } from "../router";
import type { SyncLineView } from "../sync-line";
import type { LinePart } from "../control-center";
import type { ThumbnailCache } from "../picker/images";
import type { PickerScopes } from "../picker/scopes";
import type { IconName } from "../../ui/icons";

/**
 * What a build adds to the public add-on, decided when it is built: the
 * public edition has none (none.ts); a build made with GONNAKEEPTHIS_EXTRAS
 * takes the object exported by that folder's index.ts. Every hook is
 * optional, and code that reads one behaves as the public edition when it is
 * missing. Nothing here is loaded at run time: the module is chosen by the
 * bundler (#gk-extras), so a store build carries no code it doesn't use.
 *
 * Code outside this repository imports only from ./api.ts.
 */
export interface Extras {
  sync?: SyncExtras;
  errors?: ErrorExtras;
  features?: FeatureExtras;
  ui?: UiExtras;
  shelves?: ShelfExtras;
  ai?: AiExtras;
  background?: BackgroundExtras;
  help?: HelpExtras;
  /** Further glossary terms (ui/copy.ts TERMS), for feature titles and copy checks. */
  terms?: Readonly<Record<string, string>>;
}

// ---- sync ------------------------------------------------------------------

/**
 * A place to sync to besides a bucket of one's own. Its id is the value
 * stored in the sync settings' `preset`, so once a record carries it the id
 * can never change.
 */
export interface SyncTarget {
  id: string;
  /** The store sync reads and writes, before any encryption. */
  store(s: RemoteSettings): ObjectStore;
  /** The host permission it needs, as a match pattern. */
  origin(s: RemoteSettings): string;
  /** What the settings still lack, for the UI; empty when complete. */
  missing(s: RemoteSettings): string[];
  /** Its name in sentences ("Couldn't reach … just now"). */
  providerName(s: RemoteSettings): string;
  /** Where the library goes, for "what leaves this device" lines ("your own storage" for a bucket). */
  leavesTo?(s: RemoteSettings): string;
  /** Firefox's data categories sent there besides website content, asked about before the browser may reach it (lib/platform dataConsent). */
  consent?: readonly string[];
  /** What a device on this target still needs besides access and the passphrase. */
  requires?(s: RemoteSettings): Requirement[];
  /** Devices in the Sync sheet: what this target knows about each one beyond the library's own list. */
  devices?: DeviceExtras;
}

/** A device row of the Sync sheet's Devices tab, as the extras see it. */
export interface DeviceRowView {
  id: string;
  current: boolean;
  removed: boolean;
}

/** One more entry in a device's menu. */
export interface DeviceAction {
  label: string;
  note?: string;
  run(): Promise<void>;
}

/** What a target adds to the devices list, read once with the list. */
export interface DeviceFacts {
  /** A fact the target knows for a device's line; empty or undefined adds nothing. */
  fact(row: DeviceRowView): string | undefined;
  /** More entries in a device's menu. */
  actions(row: DeviceRowView): DeviceAction[];
  /** Entries the target knows that have no device in the list yet: a line each, with one action. */
  waiting: readonly { id: string; name: string; line: string; action: DeviceAction }[];
}

export interface DeviceExtras {
  /**
   * Read beside the device list, then joined with it; undefined when it can't
   * be read (the list still shows).
   */
  read(s: RemoteSettings): Promise<((rows: readonly DeviceRowView[]) => DeviceFacts) | undefined>;
  /** Also run when a device is removed (lib/devices.ts removeDevice). */
  remove?(s: RemoteSettings, deviceId: string): Promise<void>;
  /** Said under "Right away" when a device is removed, and after "Removed from the list" once it is. */
  removed?: { now: string; done: string };
}

/** What to do with a sync failure the target understands better than sync does. */
export type SyncFailureAnswer =
  /** Stop with this line. */
  | { do: "show"; message: string; detail?: string }
  /** A failure that passes by itself: the usual quiet retry. */
  | { do: "retry" }
  /** The far side holds writes for a while: one quiet line, and a try in `minutes`. */
  | { do: "wait"; minutes: number; message: string; detail?: string };

/** Handed to onFailure: the steps it may need from sync. */
export interface SyncFailureContext {
  /** Forgets the library and its keys on this device (the device was removed elsewhere). */
  forgetThisDevice(): Promise<void>;
}

/** Handed to afterSync. */
export interface AfterSyncContext {
  /** This device's id in the library. */
  deviceId: string;
  /** The store sync used, encrypted when the library is (lib/devices.ts openRemote). */
  store: ObjectStore;
}

/** What afterSync may add to the status it ends with. */
export type AfterSyncNote = Pick<SyncStatus, "extra">;

/** What the sync line and the Sync tile are judged from. */
export interface SyncLineInput {
  settings: RemoteSettings;
  status: SyncStatus | undefined;
  /** What the keys in SyncExtras.lineKeys held when the line was read. */
  stored: Readonly<Record<string, unknown>>;
  now: Date;
}

/** What the "same library on every device" readiness is judged from. */
export interface SyncReadinessInput extends SyncLineInput {
  /** The browser lets the add-on reach the storage (undefined: nothing to reach yet). */
  access: boolean | undefined;
  /** The sync line's words, for the tile. */
  line: string;
}

/**
 * Steps that must not overlap a sync, run holding the sync lock
 * (lib/sync-runner.ts holdingSync).
 */
export interface SyncLockContext {
  /** Runs one sync now, inside the lock. */
  sync(): Promise<SyncStatus>;
  /** The sync base: what the last sync saw on each side. */
  base(): IndexedDbSyncBaseStore;
  /** Waits for work this device still does on its own pictures (reading their words). */
  settle(): Promise<void>;
}

export interface SyncExtras {
  /** Targets added to the built-in buckets (lib/remote-settings.ts PRESETS). */
  presets?: readonly SyncTarget[];
  /**
   * Fields the stored sync settings carry for these targets, merged into
   * RemoteSettings when it is read, so a stored record is parsed the same
   * way in every build that knows them. Each must read tolerantly (.catch).
   */
  fields?: Readonly<Record<string, z.ZodType>>;
  /** After a sync that worked, whatever the target. Its own failure never fails the sync. */
  afterSync?(s: RemoteSettings, report: SyncReport, ctx: AfterSyncContext): Promise<AfterSyncNote | void>;
  /**
   * Asked when a sync fails, right after the library's own "this device was
   * removed" check; undefined leaves the failure to sync. Only the far side's
   * word that this device was removed may call ctx.forgetThisDevice.
   */
  onFailure?(error: unknown, s: RemoteSettings, ctx: SyncFailureContext): Promise<SyncFailureAnswer | undefined>;
  /** Stored keys the sync line reads besides the settings and the status; pages that show the line watch them. */
  lineKeys?: readonly string[];
  /** The sync line, when the extras say it otherwise; undefined keeps `base`, the built-in one. */
  line?(input: SyncLineInput, base: SyncLineView): SyncLineView | undefined;
  /** The Sync tile's "same library on every device", when the extras judge it; undefined keeps the built-in rules. */
  readiness?(input: SyncReadinessInput): Readiness | undefined;
}

// ---- errors ----------------------------------------------------------------

/**
 * Errors from code the extras bring. Each is asked before the built-in
 * rules, and undefined means "not mine" (lib/problem.ts).
 */
export interface ErrorExtras {
  explain?(error: unknown): Problem | undefined;
  passesByItself?(error: unknown): boolean | undefined;
  isUnreachable?(error: unknown): boolean | undefined;
  /** A reference code the far side gave for this failure, for the problem list. */
  refOf?(error: unknown): string | undefined;
}

// ---- features --------------------------------------------------------------

export interface FeatureExtras {
  /** Added to the feature registry (lib/features/index.ts allFeatures), after the built-in ones. */
  list?: readonly AnyFeature[];
  /** Control Center rows for some of them (lib/control-center.ts). */
  rows?: readonly ExtraRow[];
}

/** A Control Center row an extras' feature brings, with its sheet. */
export interface ExtraRow {
  /** Its id in the Control Center and the address (#id); never one of the built-in rows'. */
  id: string;
  /** One glossary term (extras.terms). */
  title: string;
  feature: AnyFeature;
  /** The group it joins, at its end: the person's library, things on pages, or the extras. */
  group: "library" | "pages" | "extras";
  /** What it is for, shown while it is off. */
  offNote?: string;
  /** Older section addresses that open its sheet besides #id. */
  hashes?: readonly string[];
  /** Whether the row shows here; always, when left out. */
  shown?: Shown;
  /** Whether its sheet opens from this address even while the row is hidden (someone arriving with a code for it). */
  opensFrom?(hash: string): boolean;
  /** What its sheet holds. */
  sheet: ComponentType<{ onClose(): void }>;
}

// ---- ui slots ----------------------------------------------------------------

/**
 * The named places in public pages where extras may add something, with the
 * props each one is given. A page renders <Slot name=… /> (ui/Slot.tsx); with
 * nothing for that name it renders nothing. Add a place here, with its
 * props, when a page gets one:
 *
 *   "sync.sheet": { onDone(): void };
 *
 * Only for leaves that add to a page; anything that changes what a page
 * does goes through a typed hook instead.
 */
export interface SlotProps {
  /** The Sync sheet's Storage tab, when the extras show their own page there (SyncExtras.showsPage). */
  "sync.page": SyncPageProps;
  /** More ways to sync in the first choice, after "Your own storage". */
  "sync.choices": { choose(way: string): void };
  /** The top of the page for a device syncing with its own bucket. */
  "sync.bucket.top": { status: SyncStatus | undefined; choose(way: string): void };
  /** More rows on that page, before "All sync settings". */
  "sync.bucket.rows": { status: SyncStatus | undefined; choose(way: string): void };
  /** The Sync card of the stacked settings page, for settings on an extras' target. */
  "sync.card": { settings: RemoteSettings; statusLine: ReactNode };
  /** A needs-you line in a Control Center sheet whose fix is the extras' own (Requirement kind "extra", with fix). */
  "needs.extra": { why: string; need: Extract<Requirement, { kind: "extra" }> };
  /** The library page's shelf row, after the chips, while a shelf is shown: a line about it. */
  "library.shelf.note": LibraryShelfProps;
  /** The end of that row: what can be done with the shelf. */
  "library.shelf.actions": LibraryShelfProps;
  /** Anywhere in the library page: dialogs of their own (an address may open one). */
  "library.page": { notice: Notice };
  /** The top of the toolbar popup, above the picker. */
  "popup.top": Record<never, never>;
  /** The end of the popup and the sidebar: a quiet line of the extras' own. `onOpen`: it opened a page. */
  "finder.end": { onOpen?(): void };
  /** The top of the Help sheet, above the diary and Check everything. */
  "help.top": Record<never, never>;
}

/** A line for the person in the library page: a toast. */
export type Notice = (message: string, kind?: "ok" | "error" | "info") => void;

export interface LibraryShelfProps {
  shelf: Shelf;
  /** Brings the shelf up to date and reads it again, saying so. */
  refresh(): void;
  notice: Notice;
}

/** What the Sync sheet hands to the extras' page in its Storage tab. */
export interface SyncPageProps {
  settings: RemoteSettings;
  status: SyncStatus | undefined;
  /** The way picked in this tab, if any: the built-in ones are "bucket" and "choose"; the extras name their own. */
  way: string | undefined;
  choose(way: string | undefined): void;
  onClose(): void;
  /** Says something in the sheet's toast. */
  toast(text: string, tone?: "ok" | "error"): void;
}

export type SlotName = keyof SlotProps;

export type Slots = { [K in SlotName]?: ComponentType<SlotProps[K]> };

export interface UiExtras {
  slots?: Slots;
  /**
   * Whether the Sync sheet's Storage tab shows the extras' page ("sync.page")
   * for these settings and this pick, in place of the built-in bucket pages.
   */
  showsSyncPage?(s: RemoteSettings, way: string | undefined): boolean;
  /** The name of the Sync sheet's first tab ("Storage" without one). */
  syncTabLabel?: string;
  /** A code the extras know, pasted in the command bar or the Control Center (lib/pasted-code.ts). */
  pasted?(text: string): PastedCode | undefined;
}

/** Where a pasted code leads: `path` is an extension page, with its address. */
export interface PastedCode {
  kind: string;
  code: string;
  label: string;
  path: string;
}

// ---- library shelves -------------------------------------------------------

/** A library besides the person's own, shown as a shelf in the library page and the picker. */
export interface Shelf {
  id: string;
  name: string;
  /** Kept elsewhere and only read here: no tags, no unkeep, only Keep into one's own library. */
  readOnly: boolean;
  /** Its chip's hover text. */
  title?: string;
  /** An icon before the name on its chip. */
  icon?: IconName;
  /** An icon after the name, with what it means. */
  mark?: { icon: IconName; label: string };
  /** Added to its chip's class, for its look. */
  look?: string;
}

/** What the library page says about a shelf picture's Capture.added (an opaque id and a time). */
export interface ShelfAdders {
  /** Whether this device can name the ids; without, no Added by choices (a wrong name is worse than none). */
  named: boolean;
  /** The short line on a card and the long one in the open picture; undefined: nothing to say. */
  lines(added: { by: string; at: string } | undefined): { short: string; long: string } | undefined;
  /** The name of whoever `by` is, for the Added by choices; undefined when it is no longer known. */
  name(by: string): string | undefined;
  /** More about them, for a choice's hover text. */
  title?(by: string): string | undefined;
}

/** What one shelf's copy of a picture did. */
export type ShelfOutcome = "done" | "already" | "missing";

/** What the picker reads when there are shelves: everything as one, and the scope chips. */
export interface ShelfPicker {
  /** The person's own library and every shelf, read as one. */
  library: StorageProvider & ThumbnailCache;
  scopes: PickerScopes;
}

/**
 * Whether something an extras' feature brings shows on this device, asked
 * again whenever one of `watch` changes. Pages start from the last answer
 * they saw, so nothing pops in or out on load.
 */
export interface Shown {
  shown(): Promise<boolean>;
  watch: readonly string[];
}

/**
 * Other libraries the person reads or shares, beside their own. Without
 * them the library page and the picker show the person's own library only.
 */
export interface ShelfExtras {
  /** The shelves on this device, in chip order; none while they don't show here. */
  list?(): Promise<readonly Shelf[]>;
  /** A shelf's library on this device; a read-only one changes only the person's own favourites, notes and uses. */
  library?(id: string, opts: { readOnly: boolean }): LocalStorageProvider;
  /** Whether shelves show on this device (their keys in the picker's help, what settings sync carries). */
  shown?: Shown;
  /** Something changed on shelf `id` in this page: send it on after `delayMs` (an Undo window, or a moment). */
  changed?(id: string, delayMs: number): void;
  /** Brings shelf `id` up to date now; resolves when done. */
  refresh?(id: string): Promise<void>;
  /** How shelf `id`'s Capture.added reads, from what this device knows; undefined: nothing is named there. */
  adders?(id: string): Promise<ShelfAdders | undefined>;
  /** Stored keys whose change can change `adders`. */
  addersWatch?: readonly string[];
  /** Puts a picture of the person's own library on shelf `id`. */
  add?(id: string, captureId: string): Promise<ShelfOutcome>;
  /** Copies a picture of shelf `id` into the person's own library. */
  keep?(id: string, captureId: string): Promise<ShelfOutcome>;
  /** The names the usage diary records an add and a keep under (lower-case words and dashes); without, they go unrecorded. */
  diary?: { add: string; keep: string };
  /** The picker over the own library and the shelves, made once per worker. */
  picker?(): ShelfPicker;
}

// ---- ai --------------------------------------------------------------------

export interface AiExtras {
  /** Stored keys of the extras' AI choices, so settings sync carries them like the built-in ones (their features declare them). */
  choiceKeys?: readonly string[];
  /**
   * One more AI connection beside the person's own keys. In the AI settings
   * it is the provider (and picture-tool favourite) "extra", in memory only:
   * the stored record never holds it, so the choice lives in keys of its own.
   */
  connection?: ExtraAi;
  /** Its pieces of the AI sheet; each shows only with a connection. */
  cards?: AiCards;
}

/** The extras' AI connection (AiExtras.connection). */
export interface ExtraAi {
  /** Its name wherever a connection is named. */
  name: string;
  /** Who receives what is sent to it, for "leaves this device" lines. */
  leavesTo: string;
  /** What happens to it there, said after what is sent. */
  keeps: string;
  /** Said where a keep marked not for AI is held back from it: it never takes one, not even on a click. */
  heldBack: string;
  /** Stored keys it is judged from besides the AI record; pages and the worker watch them. */
  keys: readonly string[];
  /** The AI settings as they work here: its choice laid over the stored record. `got` holds `keys`. */
  lay(s: AiSettings, got: Readonly<Record<string, unknown>>): AiSettings;
  /** What to write beside the record when the settings change from `before` to `next` (both as laid). */
  writes(before: AiSettings, next: AiSettings, got: Readonly<Record<string, unknown>>): Record<string, unknown>;
  /**
   * A record from before its choice had keys of its own, read with `keys`
   * (lib/ai-settings.ts migrateAiStore): what to write instead of the usual
   * move, or undefined when there is nothing of its own in it.
   */
  migrate?(got: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined;
  /** Where it stands on this device, from `got` (its keys); undefined: it doesn't show here. */
  here(got: Readonly<Record<string, unknown>>, now?: number): ExtraAiHere | undefined;
  /** Chosen, but not here at all (this device can't use it yet): why, and the row's short fact. */
  absent: { why: string; fact: string };
  /** Its picture models. */
  pictures?: ExtraEditModels;
  /** The provider id its tagging stores with a reading, so "read by" names it. */
  reader?: string;
  /** Longest a job may take on it, per job, where that differs from the usual. */
  limits?: Partial<Record<JobId, number>>;
  /** Asked when a page that shows it opens: it may bring its state up to date (its own pace). Never throws. */
  refresh?(): Promise<void>;
  /** Its own words for a failure message it gave; undefined: not its. */
  says?(message: string): string | undefined;
  /** Learns from a failed call to it (it waits now), so every job and tool knows at once. Never throws. */
  failed?(error: unknown): Promise<void>;
  /** Its row at the foot of the AI settings (what settings sync carries). */
  syncRow?: { ids: string[]; label: string; note?: string };
  /** Its lines in the tagging settings. */
  words: {
    /** The provider list's entry. */
    option: string;
    /** Under the provider list while it is picked. */
    about(here: ExtraAiHere | undefined): string;
    /** The lead's half-sentence while it shows here ("… can do it, or you bring your own key"). */
    lead: string;
    /** What is sent and where, while it is picked. */
    sends: string;
  };
}

/** The extras' AI connection on this device, as ExtraAi.here reads it. */
export interface ExtraAiHere {
  /** It takes calls now. */
  runs: boolean;
  /** It may be offered now, whether or not the person stopped it. */
  offered: boolean;
  /** The person stopped it (everywhere, or on this device): no card, its offer comes back. */
  stopped: boolean;
  /** Chosen on another device and not answered here yet: its Ask card first, nothing sent before. */
  asks: boolean;
  /** It is gone here for good: its card says so and offers nothing else. */
  gone: boolean;
  /** The fact on its card. */
  fact: string;
  /** Chosen for tagging, and it can't take calls for a reason that passes by itself or is not the person's: why, and the row's short fact. */
  blocked?: { why: string; fact: string };
  /** Chosen and allowed, but not taking calls just now. */
  busy?: { why: string; fact: string };
  /** The site access it needs, as match patterns. */
  origins: readonly string[];
  /** When it takes calls again by itself; undefined: nothing ends by itself. */
  waitsUntil?: number;
  /** Short words for the picture tools while it waits ("waits until 1 January"). */
  waitFact?: string;
  /** Tagging with it, while it runs. */
  tagger(fetchFn?: typeof fetch): AiProvider | undefined;
  /** An answer in words (a caption to translate), while it runs. */
  ask?(prompt: string, signal?: AbortSignal): Promise<string>;
  /** Its picture engine, while it runs. */
  engine?(): EditEngine | undefined;
  /** What one run of `model` takes, in its own words. */
  cost?(model: EditModel): string;
  /** What reading `n` keeps takes, in words; undefined: not known. */
  share?(n: number): string | undefined;
}

/** The extras' pieces of the AI sheet (lib/extras AiExtras.cards). */
export interface AiCards {
  /** Offered where it may be and nothing tags yet: the press is the yes for sending to it. */
  Offer?: ComponentType<{ here: ExtraAiHere; onTaken?(next: AiSettings): void }>;
  /** Chosen on another device: asked once here before anything goes. */
  Ask?: ComponentType<Record<never, never>>;
  /** On its card, under what it does: how much is left, or why it waits. */
  Meter?: ComponentType<{ here: ExtraAiHere; onTurnOff?(): void }>;
  /** At the end of its card's actions. */
  Actions?: ComponentType<{ here: ExtraAiHere; onStopped(): void }>;
  /** Chosen, but this device can't use it yet (ExtraAi.absent): what to do. */
  Absent?: ComponentType<Record<never, never>>;
}

// ---- background ------------------------------------------------------------

/** What the background worker hands to extras when it starts. */
export interface BackgroundContext {
  platform: Platform;
  /** Message routes added to the worker's router (lib/router.ts). */
  addRoutes(routes: Routes): void;
  /** Runs `run` when the alarm `name` fires; creating the alarm is the caller's. */
  onAlarm(name: string, run: () => void | Promise<void>): void;
  /** Runs a sync now (or joins the one running); resolves when it ends. */
  sync(): Promise<unknown>;
}

export interface BackgroundExtras {
  start?(ctx: BackgroundContext): void | Promise<void>;
  /** The page a browser opens after the add-on is removed, instead of the website's (entrypoints/background.ts). */
  uninstallUrl?: string;
}

// ---- help ------------------------------------------------------------------

/** A problem report as the Help sheet has it, for HelpExtras.sendReport. */
export interface ReportToSend {
  /** The whole report, as the person read it. */
  text: string;
  /** Their own words in it. */
  words: string;
  /** An email address they gave for an answer, or "". */
  contact: string;
  version: string;
  browser: string;
}

/** How sending went: the line to show, or why it didn't go. */
export type ReportSent = { ok: true; line: string } | { ok: false; why: string };

export interface HelpExtras {
  /**
   * Sends a report from the Help sheet (a Send button and an email field
   * appear), instead of the person sending it by email. Called inside the
   * click: anything it asks the browser for, it asks before its first await.
   */
  sendReport?(report: ReportToSend): Promise<ReportSent>;
  /** More strings a report must never carry, with what to write instead, from the sync settings. */
  secrets?(settings: RemoteSettings): ReadonlyArray<readonly [string, string]>;
  /** The Help row's line while the extras have something to say there; undefined: the usual line. */
  line?: { watch: readonly string[]; read(): Promise<readonly LinePart[] | undefined> };
}

// ---- manifest --------------------------------------------------------------

/**
 * The default export of manifest.ts beside the extras' index.ts, merged into
 * the manifest by wxt.config.ts. Not part of the Extras object: the manifest
 * is written at build time, before any of this code runs.
 */
export type ExtrasManifest = (browser: string) => {
  /** Firefox add-on ids: `installed` for signed and store builds, `test` for every other build. */
  gecko?: { installed?: string; test?: string };
  /** Firefox optional data collection added to the public list. */
  firefoxData?: readonly string[];
};
