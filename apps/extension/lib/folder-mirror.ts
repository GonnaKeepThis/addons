import type { Capture, StorageProvider } from "@gonnakeepthis/core";
import { downloadName, LIBRARY_JSON, libraryJson } from "@gonnakeepthis/library";
import { z } from "zod";

/**
 * A copy of every kept picture as a plain file in a folder under Downloads,
 * so the collection works outside the browser: drag a GIF from Finder into
 * WhatsApp, open it in Preview, back it up with everything else.
 *
 * Written through the browser's downloads feature, so no helper program is
 * needed and it works the same in Firefox and Chrome. What that costs:
 * - The folder can only be inside the Downloads folder.
 * - The browser can delete a file it downloaded only while the download is
 *   still in its list. Clearing the download history leaves the files of
 *   pictures unkept afterwards in the folder.
 *
 * In Chrome the user can instead pick any folder (File System Access): the
 * folder's handle is kept in IndexedDB (lib/folder-handle.ts) and the files
 * are written into it directly, with none of the limits above. Chrome may
 * ask again for permission to write there after a restart; until the user
 * says yes the pass reports `needsAccess`.
 *
 * One file per distinct picture (content hash), named like the library's
 * Download button: subreddit, title, short hash. What has been written is
 * remembered in browser.storage.local, not in the library records, so the
 * library's stored shape does not change.
 */

/** Each value falls back on its own: one this build cannot read (a newer version's) never turns the copy off. */
export const FolderSettings = z.looseObject({
  enabled: z.boolean().catch(false).default(false),
  /** Inside Downloads. Slashes make subfolders. */
  folder: z.string().catch("GonnaKeepThis").default("GonnaKeepThis"),
  /** Unkeeping a picture deletes its file too (when the browser still can). */
  deleteOnUnkeep: z.boolean().catch(true).default(true),
  /** Downloads/<folder>, or a folder the user picked (Chrome). */
  place: z.enum(["downloads", "directory"]).catch("downloads").default("downloads"),
  /** The picked folder's name, to show. The handle itself is in IndexedDB. */
  directoryName: z.string().catch("").default(""),
});
export type FolderSettings = z.infer<typeof FolderSettings>;

export const FOLDER_KEY = "gonnakeepthis:folder";
export const FOLDER_FILES_KEY = "gonnakeepthis:folder-files";
export const FOLDER_MIRROR_MESSAGE = "gonnakeepthis/folder-mirror";
/** "Show the folder": answered with a ShowFolderResult. */
export const FOLDER_SHOW_MESSAGE = "gonnakeepthis/folder-show";
export const FolderShowRequest = z.object({ type: z.literal(FOLDER_SHOW_MESSAGE), contentHash: z.string().regex(/^[0-9a-f]{64}$/).optional() });
/**
 * The folder's library.json as last written: a hash of the records in it
 * (so an unchanged library writes nothing), where, and when.
 */
export const FOLDER_RECORDS_KEY = "gonnakeepthis:folder-records";
const FolderRecords = z.object({ hash: z.string(), name: z.string(), at: z.string(), place: z.enum(["downloads", "directory"]), downloadId: z.number().int().optional() });
type FolderRecords = z.infer<typeof FolderRecords>;
/**
 * At most this often for a change that wrote no picture (a use, a tag), so a
 * day of sending does not mean a download every minute. A pass that wrote or
 * removed pictures writes library.json with them, at once.
 */
export const RECORDS_EVERY_MS = 10 * 60e3;
/** Set while the picked folder waits for the user's OK to write again. */
export const FOLDER_ACCESS_KEY = "gonnakeepthis:folder-needs-access";
/** Optional permissions the switch asks for. downloads.ui (Chrome) keeps the download bubble from popping up per file. */
export const folderPermissions = (firefox: boolean) => (firefox ? ["downloads"] : ["downloads", "downloads.ui"]);

/** What was written for one picture. Keyed by content hash. */
export const MirroredFile = z.object({
  /** Path relative to Downloads, as asked for; or the file's name in the picked folder. */
  name: z.string(),
  /** Written into the picked folder rather than through downloads. */
  place: z.literal("directory").optional(),
  /** The browser's download id; needed to show or delete the file later. */
  downloadId: z.number().int().optional(),
  at: z.string(),
  /** The last write failed; retried by "Copy everything now", or after a while. */
  failedAt: z.string().optional(),
  error: z.string().optional(),
  /** No kept picture uses this file any more since then (deleted after a grace period, for Undo). */
  goneAt: z.string().optional(),
  /** The picked folder's name when this was written there, so a file in a folder picked before is not taken for one in this one. */
  dir: z.string().optional(),
});
export type MirroredFile = z.infer<typeof MirroredFile>;
export type MirroredFiles = Record<string, MirroredFile>;

export function parseFolderSettings(raw: unknown): FolderSettings {
  const parsed = FolderSettings.safeParse(raw ?? {});
  return parsed.success ? parsed.data : FolderSettings.parse({});
}

export function parseMirroredFiles(raw: unknown): MirroredFiles {
  if (!raw || typeof raw !== "object") return {};
  const out: MirroredFiles = {};
  for (const [hash, value] of Object.entries(raw)) {
    const parsed = MirroredFile.safeParse(value);
    if (parsed.success) out[hash] = parsed.data;
  }
  return out;
}

/**
 * A folder name the browsers accept under Downloads: no drive letters, no
 * "..", no characters Windows or macOS refuse, no leading dots or spaces.
 */
export function cleanFolder(folder: string): string {
  const parts = folder
    .split(/[\\/]+/)
    .map((p) =>
      p
        // eslint-disable-next-line no-control-regex
        .replace(/[<>:"|?*\u0000-\u001f~]/g, "")
        .replace(/^[.\s]+|[.\s]+$/g, "")
        .slice(0, 60),
    )
    .filter((p) => p && p !== "." && p !== "..");
  return parts.slice(0, 4).join("/") || "GonnaKeepThis";
}

/** The file's path under Downloads. Stable: the same picture always gets the same name. */
export const mirrorPath = (folder: string, capture: Capture) => `${cleanFolder(folder)}/${downloadName(capture)}`;

/** Which folder these settings write to. A pass that started under another one stops, and what it wrote is not taken for this folder's. */
export const folderIdentity = (settings: FolderSettings) => (settings.place === "directory" ? `directory:${settings.directoryName}` : `downloads:${cleanFolder(settings.folder)}`);

/**
 * Whether a written file is in the folder these settings write to. One
 * written to the other place, or to a folder used before, is not: the new
 * folder gets its own copy, and the old one stays where it is.
 */
export function inFolder(entry: MirroredFile, settings: FolderSettings): boolean {
  if ((entry.place ?? "downloads") !== settings.place) return false;
  // Entries written before `dir` was kept count as this folder's.
  if (settings.place === "directory") return entry.dir === undefined || entry.dir === settings.directoryName;
  const prefix = `${cleanFolder(settings.folder)}/`;
  return entry.name.startsWith(prefix) && !entry.name.slice(prefix.length).includes("/");
}

/** The slice of browser.downloads this uses: lib/platform owns its shape. */
export type { DownloadDelta, DownloadsApi } from "./platform";
import type { DownloadDelta, DownloadsApi, KeyValueStore } from "./platform";
import { updateIn } from "./platform/exclusive";
import { ensureOffscreen } from "./offscreen";
import { noteProblem } from "./problem-log";

/** The slice of a FileSystemDirectoryHandle this uses. */
export interface DirectoryLike {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }> }>;
  removeEntry(name: string): Promise<void>;
}

export interface KeyValue {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  update?: KeyValueStore["update"];
}

export interface MirrorDeps {
  library: () => Pick<StorageProvider, "listCaptures" | "getFile" | "listUnreadable">;
  /** Undefined until the downloads permission is granted. */
  downloads: () => DownloadsApi | undefined;
  /** The picked folder; "no-access" while the browser waits for the user's OK. */
  directory?: () => Promise<DirectoryLike | "no-access" | undefined>;
  local: KeyValue;
  /** A URL the downloads API can fetch the bytes from, and how to let it go. */
  urlFor?: (source: UrlSource) => Promise<{ url: string; release(): void }>;
  now?: () => Date;
  /** How long a file waits after its last picture went, so Undo does not cost the file. */
  graceMs?: number;
  /** Called when a pass left work for later (deletions in their grace period, a calm library.json rewrite); a call replaces the previous one. */
  later?: (ms: number) => void;
  /** Per download with no progress, before giving up on it. */
  timeoutMs?: number;
  /** How often a running download is looked up, should its events not come. */
  pollMs?: number;
  /** How long Chrome's download bubble stays hidden after the last of its downloads. */
  bubbleSettleMs?: number;
  /** One-shot alarms: a worker stopped while the bubble was hidden wakes to show it again. */
  alarms?: { create(name: string, info: { delayInMinutes: number }): unknown; clear(name: string): unknown };
  /** Shows one download in Finder or Explorer; fails when it cannot. */
  show?: (downloadId: number) => Promise<void>;
  /** How many written files each pass looks for on disk (SAMPLE_SIZE). */
  sampleSize?: number;
}

export type ShowFolderResult = { ok: true } | { ok: false; why: "off" | "no-permission" | "empty" | "failed"; detail?: string };

const slashed = (path: string) => path.replace(/\\/g, "/");
/** Whether a path the browser reports is the file a record names (relative to Downloads). */
const sameFile = (filename: string | undefined, name: string) => !!filename && (slashed(filename) === name || slashed(filename).endsWith(`/${name}`));
const nameRegex = (name: string) => `${name.split("/").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\\\/]")}$`;

/**
 * The browser's download of a written file, checked by its path. A stored id
 * alone is not enough: Firefox numbers its downloads afresh on every start
 * (and a temporary add-on loaded again starts over), so an old id can name
 * someone else's download.
 */
export async function downloadFor(downloads: DownloadsApi, entry: Pick<MirroredFile, "name" | "downloadId">): Promise<number | undefined> {
  if (entry.downloadId !== undefined) {
    const [item] = await downloads.search({ id: entry.downloadId }).catch(() => []);
    if (item && sameFile(item.filename, entry.name)) return item.id;
  }
  const items = await downloads.search({ filenameRegex: nameRegex(entry.name), orderBy: ["-startTime"], limit: 10 }).catch(() => []);
  return items.find((i) => sameFile(i.filename, entry.name) && i.exists !== false && (i.state ?? "complete") === "complete")?.id;
}

export interface MirrorResult {
  /** False: switched off, or no permission. */
  ran: boolean;
  /** The pass stopped early: switched off or permission taken back, another folder chosen, or every write failing. */
  stopped?: "off" | "moved" | "failing";
  /** library.json was written in this pass: every record, so the folder brings the whole library back. */
  records?: boolean;
  written: number;
  /** Already in the folder. */
  present: number;
  /** Kept as a link: there is no file in the browser to copy. */
  linkOnly: number;
  removed: number;
  failed: number;
  errors: string[];
  /** The picked folder needs the user's OK again before anything can be written. */
  needsAccess?: boolean;
}

const RETRY_FAILED_MS = 6 * 3600e3;
/**
 * The list of written files is saved after this many files, or this long,
 * and at the end of a pass: a first pass over thousands of pictures would
 * otherwise rewrite the whole growing list once per file. A pass cut short
 * loses at most the last batch from the list; those files are simply
 * written again (same name, same bytes) next time.
 */
const SAVE_EVERY_FILES = 100;
const SAVE_EVERY_MS = 10_000;
/**
 * Each pass looks for this many written files on disk, taking turns through
 * the list, so a file deleted by hand comes back without every pass asking
 * the disk about every file.
 */
export const SAMPLE_SIZE = 20;
/** Settings and permission are looked at again this often during a pass, so switching off stops it within a few files. */
const CHECK_EVERY_FILES = 10;
/** This many failed writes in a row (a full disk, a refused folder) stop the pass: the rest would fail too. */
const FAILURES_IN_A_ROW = 10;
/** A failed library.json is tried again after this long. */
export const RECORDS_RETRY_MS = 5 * 60e3;
/**
 * More files than this going at once, and more than MASS_SHARE of them,
 * looks more like a library read that came back short for a moment (an
 * import refilling it, a storage hiccup) than like unkeeps: those files are
 * deleted only once still unused MASS_WAIT_MS later.
 */
const MASS_FEW = 5;
const MASS_SHARE = 0.2;
export const MASS_WAIT_MS = 10 * 60e3;
/** Above this a file is not turned into a data: URL: base64 of a large video would hold several copies of it in memory. */
export const DATA_URL_MAX_BYTES = 20 * 1024 * 1024;
export const FOLDER_BUBBLE_ALARM = "gonnakeepthis-folder-bubble";

/**
 * Chrome's service worker has no blob: URLs, so it asks the offscreen
 * document (a page) for one. The page reads the picture from the library
 * itself: a stored picture is a file on disk to the browser, so no bytes
 * pass through either side. library.json, made in the worker, goes over as
 * text. Revoked when the download is done; ones a stopped worker never gave
 * back are dropped after a while.
 */
export const FOLDER_URL_MESSAGE = "gonnakeepthis/folder-url";
export type FolderUrlRequest =
  | { type: typeof FOLDER_URL_MESSAGE; contentHash: string; mimeType: string }
  | { type: typeof FOLDER_URL_MESSAGE; text: string; mimeType: string }
  | { type: typeof FOLDER_URL_MESSAGE; revoke: string };
export const isFolderUrlRequest = (m: unknown): m is FolderUrlRequest => typeof m === "object" && m !== null && (m as { type?: unknown }).type === FOLDER_URL_MESSAGE;
const OFFSCREEN_URL_LIFE_MS = 30 * 60e3;
const offscreenUrls = new Map<string, number>();

/** The offscreen document's side of FOLDER_URL_MESSAGE. */
export async function folderUrlHere(request: FolderUrlRequest, getFile: (contentHash: string) => Promise<Blob | undefined>): Promise<{ url?: string }> {
  const now = Date.now();
  for (const [url, at] of offscreenUrls)
    if (now - at > OFFSCREEN_URL_LIFE_MS) {
      URL.revokeObjectURL(url);
      offscreenUrls.delete(url);
    }
  if ("revoke" in request) {
    if (offscreenUrls.delete(request.revoke)) URL.revokeObjectURL(request.revoke);
    return {};
  }
  let blob: Blob | undefined;
  if ("text" in request) blob = new Blob([request.text], { type: request.mimeType });
  else {
    const stored = await getFile(request.contentHash);
    // The type decides the file's extension in Chrome; wrapping a stored blob copies no bytes.
    blob = stored && (stored.type === request.mimeType ? stored : new Blob([stored], { type: request.mimeType }));
  }
  if (!blob) return {};
  const url = URL.createObjectURL(blob);
  offscreenUrls.set(url, now);
  return { url };
}

/** What a URL is made from: a picture the library holds (by its hash, for the offscreen document), or library.json's text. */
export type UrlSource = { blob: Blob; contentHash?: string } | { text: string; mimeType: string };

async function offscreenUrlFor(source: UrlSource): Promise<{ url: string; release(): void } | undefined> {
  let request: FolderUrlRequest;
  if ("text" in source) request = { type: FOLDER_URL_MESSAGE, text: source.text, mimeType: source.mimeType };
  else if (source.contentHash) request = { type: FOLDER_URL_MESSAGE, contentHash: source.contentHash, mimeType: source.blob.type || "application/octet-stream" };
  else return undefined;
  if (!(await ensureOffscreen())) return undefined;
  const reply = (await browser.runtime.sendMessage(request)) as { url?: unknown } | undefined;
  if (typeof reply?.url !== "string") return undefined;
  const url = reply.url;
  return { url, release: () => void browser.runtime.sendMessage({ type: FOLDER_URL_MESSAGE, revoke: url } satisfies FolderUrlRequest).catch(() => undefined) };
}

/**
 * A URL for one file, holding as little of it in memory as the browser
 * allows: a blob: URL where the context has them (Firefox's background
 * page), one from the offscreen document in Chrome, and only failing both
 * a data: URL (the whole file as text), for files up to DATA_URL_MAX_BYTES.
 */
export async function defaultUrlFor(source: UrlSource): Promise<{ url: string; release(): void }> {
  if (typeof URL.createObjectURL === "function") {
    const url = URL.createObjectURL("text" in source ? new Blob([source.text], { type: source.mimeType }) : source.blob);
    return { url, release: () => URL.revokeObjectURL(url) };
  }
  const offscreen = await offscreenUrlFor(source).catch(() => undefined);
  if (offscreen) return offscreen;
  const size = "text" in source ? source.text.length : source.blob.size;
  if (size > DATA_URL_MAX_BYTES) throw new Error(`the file is too large to copy here (${Math.round(size / 1048576)} MB)`);
  if ("text" in source) return { url: `data:${source.mimeType};charset=utf-8,${encodeURIComponent(source.text)}`, release: () => undefined };
  const bytes = new Uint8Array(await source.blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { url: `data:${source.blob.type || "application/octet-stream"};base64,${btoa(binary)}`, release: () => undefined };
}

export class FolderMirror {
  #running: Promise<MirrorResult> | undefined;
  /** A pass is under way (a new version of the add-on waits for it: lib/update-wait.ts). */
  get running(): boolean {
    return !!this.#running;
  }
  /** The pass asked for during a pass: everyone who asked waits for it, forced if any of them asked for that. */
  #again: { force: boolean; promise: Promise<MirrorResult>; resolve(r: MirrorResult): void; reject(e: unknown): void } | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Where the next look for files on disk starts; a random start per worker, so restarts don't look at the same few. */
  #sampleAt: number | undefined;
  /** Writes in progress that keep Chrome's download bubble hidden. */
  #hushed = 0;
  #bubbleOff = false;
  #bubbleTimer: ReturnType<typeof setTimeout> | undefined;
  #alarmAt = 0;

  constructor(private readonly deps: MirrorDeps) {}

  async settings(): Promise<FolderSettings> {
    return parseFolderSettings((await this.deps.local.get(FOLDER_KEY))[FOLDER_KEY]);
  }

  async files(): Promise<MirroredFiles> {
    return parseMirroredFiles((await this.deps.local.get(FOLDER_FILES_KEY))[FOLDER_FILES_KEY]);
  }

  /**
   * Writes these entries (null: forgets it) into the list as it is stored
   * now. A pass runs for minutes and Show folder can change the list
   * meanwhile, so neither writes back its whole copy. With `identity`, writes
   * nothing (and answers false) once the settings name another folder: the
   * list was emptied for that one, and these files are not in it.
   */
  async #patchFiles(changes: ReadonlyMap<string, MirroredFile | null>, identity?: string): Promise<boolean> {
    if (!changes.size) return true;
    let same = true;
    await updateIn(this.deps.local, [FOLDER_FILES_KEY, FOLDER_KEY], (got) => {
      if (identity !== undefined && folderIdentity(parseFolderSettings(got[FOLDER_KEY])) !== identity) {
        same = false;
        return undefined;
      }
      // Entries this change does not name are kept as stored, unparsed: reading the whole list stays for the readers.
      const raw = got[FOLDER_FILES_KEY];
      const all: Record<string, unknown> = raw && typeof raw === "object" ? { ...(raw as Record<string, unknown>) } : {};
      for (const [hash, entry] of changes) {
        if (entry) all[hash] = entry;
        else delete all[hash];
      }
      return { [FOLDER_FILES_KEY]: all };
    });
    return same;
  }

  /** Forget what was written (a new folder): the next pass writes everything there. Files already written stay. */
  async forget(): Promise<void> {
    await this.deps.local.set({ [FOLDER_FILES_KEY]: {}, [FOLDER_RECORDS_KEY]: null });
  }

  /** A pass shortly, after a burst of changes settles. */
  soon(delayMs = 1500): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.run().catch((e: unknown) => console.warn("GonnaKeepThis: folder", e));
    }, delayMs);
  }

  /**
   * Brings the folder up to date. One pass at a time; a call during a pass
   * gets the pass that runs once more after it. `force` writes every file
   * again (over the old copy) and retries failures. Without it a pass looks
   * on disk for files deleted by hand as the browser allows (one question to
   * Chrome's downloads, a few files of a picked folder), and Firefox's
   * downloads cannot always tell a deleted file (downloadsTarget), so a
   * forced pass is the sure way to put back everything deleted or moved by hand.
   */
  run(options: { force?: boolean } = {}): Promise<MirrorResult> {
    if (this.#running) {
      if (!this.#again) {
        let resolve!: (r: MirrorResult) => void;
        let reject!: (e: unknown) => void;
        const promise = new Promise<MirrorResult>((yes, no) => ((resolve = yes), (reject = no)));
        // Nobody may be waiting for it (soon() logs its own failures).
        promise.catch(() => undefined);
        this.#again = { force: false, promise, resolve, reject };
      }
      if (options.force) this.#again.force = true;
      return this.#again.promise;
    }
    this.#running = this.#pass(!!options.force).finally(() => {
      this.#running = undefined;
      const again = this.#again;
      this.#again = undefined;
      if (again) this.run({ force: again.force }).then(again.resolve, again.reject);
    });
    return this.#running;
  }

  async #pass(force: boolean): Promise<MirrorResult> {
    const result: MirrorResult = { ran: false, written: 0, present: 0, linkOnly: 0, removed: 0, failed: 0, errors: [] };
    const settings = await this.settings();
    if (!settings.enabled) return result;
    const identity = folderIdentity(settings);
    let target: Target;
    if (settings.place === "directory") {
      const dir = await this.deps.directory?.().catch(() => undefined);
      if (dir === "no-access") {
        result.needsAccess = true;
        await this.deps.local.set({ [FOLDER_ACCESS_KEY]: true });
        return result;
      }
      if (!dir) return result;
      target = directoryTarget(dir);
      // Written only when it changes: most passes find it already off.
      await updateIn(this.deps.local, FOLDER_ACCESS_KEY, (got) => (got[FOLDER_ACCESS_KEY] === false ? undefined : { [FOLDER_ACCESS_KEY]: false }));
    } else {
      const downloads = this.deps.downloads();
      if (!downloads) return result;
      target = downloadsTarget(downloads, cleanFolder(settings.folder), (source, name) => this.#write(downloads, source, name, { quiet: true }));
    }
    result.ran = true;
    const now = this.deps.now ?? (() => new Date());
    const library = this.deps.library();
    const captures = await library.listCaptures();
    const files = await this.files();
    // What this pass changed, written as changes (#patchFiles), not as its whole copy.
    const touched = new Set<string>();
    // Files written to the other place or to a folder used before are not this folder's; they stay where they are.
    for (const [hash, entry] of Object.entries(files))
      if (!inFolder(entry, settings)) {
        delete files[hash];
        touched.add(hash);
      }
    let stopped: MirrorResult["stopped"];
    let savedAt = Date.now();
    let unsaved = 0;
    const save = async () => {
      savedAt = Date.now();
      unsaved = 0;
      const changes = new Map([...touched].map((h) => [h, files[h] ?? null] as const));
      touched.clear();
      if (!(await this.#patchFiles(changes, identity))) stopped ??= "moved";
    };
    // Switched off, the permission taken back, or another folder chosen since the pass began.
    const stillOn = async () => {
      const current = await this.settings().catch(() => undefined);
      if (!current?.enabled || (settings.place === "downloads" && !this.deps.downloads())) stopped ??= "off";
      else if (folderIdentity(current) !== identity) stopped ??= "moved";
      return !stopped;
    };

    // One file per picture; a record kept as a link has nothing to copy unless the file came along later.
    const wanted = new Map<string, Capture>();
    const linkOnly = new Set<string>();
    for (const c of captures) {
      if (wanted.has(c.contentHash)) continue;
      if (c.media.stored === "link") linkOnly.add(c.contentHash);
      else wanted.set(c.contentHash, c);
    }

    let writeFailures = 0;
    let firstError: string | undefined;
    try {
      // The list is trusted, except for what a look at disk finds gone (a forced pass writes them all anyway).
      const look = target.asksAll ? Object.entries(files).filter(([h, e]) => wanted.has(h) && !e.failedAt) : this.#sample(files, wanted);
      const missing = force ? new Set<string>() : await target.missing(look).catch(() => new Set<string>());
      let inARow = 0;
      let sinceCheck = 0;
      for (const [hash, capture] of wanted) {
        const had = files[hash];
        if (had?.goneAt) {
          delete had.goneAt;
          touched.add(hash);
        }
        if (had && !had.failedAt && !force && !missing.has(hash)) {
          result.present++;
          continue;
        }
        if (had?.failedAt && !force && now().getTime() - Date.parse(had.failedAt) < RETRY_FAILED_MS) {
          result.failed++;
          continue;
        }
        const file = await library.getFile(hash).catch(() => undefined);
        if (!file) {
          linkOnly.add(hash);
          continue;
        }
        // A file written before keeps its name, so writing it again replaces it instead of leaving a second copy
        // under a newer title. A failed one takes the current name: the old one may be what the browser refused.
        const name = had && !had.failedAt ? had.name : settings.place === "directory" ? downloadName(capture) : mirrorPath(settings.folder, capture);
        const where = settings.place === "directory" ? { place: "directory" as const, dir: settings.directoryName } : {};
        const written = await target.write({ blob: file, contentHash: hash }, name);
        if (written.ok) {
          inARow = 0;
          // The older download of the same file leaves the browser's list; the file is the new one.
          if (had?.downloadId !== undefined && had.downloadId !== written.id) await target.forget(had, written.id);
          files[hash] = { name, ...(written.id !== undefined ? { downloadId: written.id } : {}), ...where, at: now().toISOString() };
          result.written++;
        } else {
          inARow++;
          writeFailures++;
          firstError ??= written.error;
          files[hash] = { name, ...where, at: now().toISOString(), failedAt: now().toISOString(), error: written.error };
          result.failed++;
          if (result.errors.length < 5) result.errors.push(`${name}: ${written.error}`);
        }
        touched.add(hash);
        if (++unsaved >= SAVE_EVERY_FILES || Date.now() - savedAt >= SAVE_EVERY_MS) await save();
        if (stopped) break;
        // A failure is often the first sign: the copy switched off or the permission taken back meanwhile.
        if (++sinceCheck >= CHECK_EVERY_FILES || !written.ok) {
          sinceCheck = 0;
          if (!(await stillOn())) break;
        }
        if (inARow >= FAILURES_IN_A_ROW) {
          stopped = "failing";
          break;
        }
      }
      if (stopped) {
        result.stopped = stopped;
        await save();
        if (stopped === "off") await this.bubbleOn();
        return result;
      }
      for (const hash of linkOnly) if (!wanted.has(hash)) result.linkOnly++;

      // Files no kept picture uses any more. Records this version cannot read
      // may still use them, so nothing is deleted while there are any. Asked
      // only when there is such a file: it is a second read of the whole library.
      const orphans = Object.entries(files).filter(([hash]) => !wanted.has(hash));
      const unreadable = orphans.length ? ((await library.listUnreadable?.().catch(() => [])) ?? []) : [];
      const grace = this.deps.graceMs ?? 20_000;
      // A library read empty, or many files going at once, waits longer (MASS_WAIT_MS); an empty library never deletes its folder.
      const empty = captures.length === 0;
      const mass = empty || (orphans.length > MASS_FEW && orphans.length > MASS_SHARE * Object.keys(files).length);
      const wait = mass ? Math.max(grace, MASS_WAIT_MS) : grace;
      let nextOrphanPass = Infinity;
      for (const [hash, entry] of orphans) {
        if (unreadable.length > 0) continue;
        if (!entry.goneAt) {
          entry.goneAt = now().toISOString();
          touched.add(hash);
          if (!empty) nextOrphanPass = Math.min(nextOrphanPass, wait + 1000);
          continue;
        }
        const age = now().getTime() - Date.parse(entry.goneAt);
        if (empty) continue;
        if (age < wait) {
          nextOrphanPass = Math.min(nextOrphanPass, wait - age + 1000);
          continue;
        }
        if (settings.deleteOnUnkeep && !entry.failedAt && (await target.remove(entry))) result.removed++;
        delete files[hash];
        touched.add(hash);
      }
      await save();
      if (stopped) {
        result.stopped = stopped;
        return result;
      }
      // While the library looks short, library.json keeps what it last held.
      const recordsWait = mass && orphans.length > 0 && result.removed === 0 && unreadable.length === 0 ? undefined : await this.#records(target, settings, identity, captures, result, force, now);
      // One follow-up pass, at the sooner of the two waits: a later call replaces the earlier.
      const next = Math.min(nextOrphanPass, recordsWait ?? Infinity);
      if (next < Infinity) this.deps.later?.(next);
    } finally {
      // A pass that stopped on an error still keeps what it wrote.
      if (touched.size) await save().catch(() => undefined);
      // One line for the pass, not one per file: each line is a storage write of its own.
      if (writeFailures)
        void noteProblem({ where: "folder", text: `${stopped === "failing" ? "stopped after " : ""}${writeFailures} write${writeFailures === 1 ? "" : "s"} failed: ${firstError ?? "unknown"}`.slice(0, 200) });
    }
    return result;
  }

  /** The next few written files to look for on disk, in turn through the list. */
  #sample(files: MirroredFiles, wanted: ReadonlyMap<string, Capture>): Array<[string, MirroredFile]> {
    const size = this.deps.sampleSize ?? SAMPLE_SIZE;
    const candidates = Object.keys(files)
      .filter((h) => wanted.has(h) && !files[h]!.failedAt)
      .sort();
    if (!candidates.length || size <= 0) return [];
    const start = (this.#sampleAt ??= Math.floor(Math.random() * candidates.length)) % candidates.length;
    const picked = candidates.length <= size ? candidates : Array.from({ length: size }, (_, i) => candidates[(start + i) % candidates.length]!);
    this.#sampleAt = (start + size) % candidates.length;
    return picked.map((h) => [h, files[h]!]);
  }

  /**
   * Writes library.json beside the pictures: the records (tags, notes,
   * sources, uses, what was made), as an export holds them. Only when they
   * changed, and for changes that wrote no picture at most every
   * RECORDS_EVERY_MS, so Firefox's downloads panel does not open for every
   * use. Answers when to run again, if that is needed.
   */
  async #records(target: Target, settings: FolderSettings, identity: string, captures: Capture[], result: MirrorResult, force: boolean, now: () => Date): Promise<number | undefined> {
    const got = FolderRecords.safeParse((await this.deps.local.get(FOLDER_RECORDS_KEY))[FOLDER_RECORDS_KEY]);
    const last = got.success && got.data.place === settings.place ? got.data : undefined;
    const hash = recordsSignature(captures);
    const name = settings.place === "directory" ? LIBRARY_JSON : `${cleanFolder(settings.folder)}/${LIBRARY_JSON}`;
    if (!force && last?.hash === hash && last.name === name) return undefined;
    const pictures = result.written > 0 || result.removed > 0;
    const wait = last ? RECORDS_EVERY_MS - (now().getTime() - Date.parse(last.at)) : 0;
    if (!force && !pictures && last?.name === name && wait > 0) return wait + 1000;
    const sorted = [...captures].sort((a, b) => (a.id < b.id ? -1 : 1));
    const written = await target.write({ text: libraryJson(sorted, now()), mimeType: "application/json" }, name);
    if (!written.ok) {
      result.failed++;
      if (result.errors.length < 5) result.errors.push(`${name}: ${written.error}`);
      void noteProblem({ where: "folder", text: `library.json failed: ${written.error}` });
      return RECORDS_RETRY_MS;
    }
    // The download list keeps only the newest library.json; the file on disk is that one.
    if (last?.downloadId !== undefined && last.downloadId !== written.id) await target.forget({ name: last.name, at: last.at, downloadId: last.downloadId }, written.id);
    const next: FolderRecords = { hash, name, at: now().toISOString(), place: settings.place, ...(written.id !== undefined ? { downloadId: written.id } : {}) };
    // Not over a newer folder's (forget() cleared it for that one).
    await updateIn(this.deps.local, [FOLDER_RECORDS_KEY, FOLDER_KEY], (current) => (folderIdentity(parseFolderSettings(current[FOLDER_KEY])) === identity ? { [FOLDER_RECORDS_KEY]: next } : undefined));
    result.records = true;
    return undefined;
  }

  /**
   * Shows the folder in Finder or Explorer, by showing a file in it. Finds a
   * download that is really one of the files; failing that (the browser
   * forgot them: a restart, a cleared list), writes the newest picture again
   * and shows that one. Says why when nothing works, never does nothing.
   */
  async show(contentHash?: string): Promise<ShowFolderResult> {
    const settings = await this.settings();
    if (!settings.enabled || settings.place === "directory") return { ok: false, why: "off" };
    const downloads = this.deps.downloads();
    if (!downloads || !this.deps.show) return { ok: false, why: "no-permission" };
    const identity = folderIdentity(settings);
    const files = await this.files();
    const entries = Object.entries(files)
      .filter(([h, f]) => inFolder(f, settings) && !f.failedAt && !f.goneAt && (!contentHash || h === contentHash))
      .sort(([, a], [, b]) => b.at.localeCompare(a.at));
    let detail: string | undefined;
    const tryShow = async (id: number) => {
      try {
        await this.deps.show!(id);
        return true;
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error);
        return false;
      }
    };
    for (const [hash, entry] of entries.slice(0, 5)) {
      const id = await downloadFor(downloads, entry);
      if (id === undefined) continue;
      if (id !== entry.downloadId) {
        files[hash] = { ...entry, downloadId: id };
        await this.#patchFiles(new Map([[hash, files[hash]!]]), identity);
      }
      if (await tryShow(id)) return { ok: true };
    }
    // None the browser still knows: that picture (or the newest kept one), written again.
    const library = this.deps.library();
    const captures = await library.listCaptures();
    const newest = captures.filter((c) => c.media.stored !== "link" && (!contentHash || c.contentHash === contentHash)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!newest) return { ok: false, why: "empty" };
    const file = await library.getFile(newest.contentHash).catch(() => undefined);
    if (!file) return { ok: false, why: "empty" };
    const had = files[newest.contentHash];
    // Under the name it has in the folder already, so no second copy is left there.
    const name = had && inFolder(had, settings) && !had.failedAt ? had.name : mirrorPath(settings.folder, newest);
    const written = await this.#write(downloads, { blob: file, contentHash: newest.contentHash }, name);
    if (!written.ok) return { ok: false, why: "failed", detail: written.error };
    const now = this.deps.now ?? (() => new Date());
    if (had?.downloadId !== undefined && had.downloadId !== written.id) {
      const old = await downloadFor(downloads, { name: had.name, downloadId: had.downloadId });
      if (old !== undefined && old !== written.id) await downloads.erase({ id: old }).catch(() => undefined);
    }
    files[newest.contentHash] = { name, downloadId: written.id, at: now().toISOString() };
    await this.#patchFiles(new Map([[newest.contentHash, files[newest.contentHash]!]]), identity);
    if (await tryShow(written.id)) return { ok: true };
    return { ok: false, why: "failed", ...(detail ? { detail } : {}) };
  }

  /**
   * Chrome's download bubble stays hidden only while these downloads run
   * (`quiet`): hidden for good, it would hide the person's own downloads too.
   * It comes back once they pause for bubbleSettleMs (back on between every
   * two files, it would flicker), whatever happened to them. A one-shot alarm
   * a minute ahead wakes a worker stopped meanwhile, whose start shows it.
   */
  async #hush(downloads: DownloadsApi, hide: boolean): Promise<void> {
    if (!downloads.setUiOptions) return;
    if (!hide) {
      if (--this.#hushed > 0) return;
      if (this.#bubbleTimer) clearTimeout(this.#bubbleTimer);
      this.#bubbleTimer = setTimeout(() => {
        this.#bubbleTimer = undefined;
        if (this.#hushed === 0) void this.bubbleOn();
      }, this.deps.bubbleSettleMs ?? 1500);
      return;
    }
    this.#hushed++;
    if (this.#bubbleTimer) clearTimeout(this.#bubbleTimer);
    this.#bubbleTimer = undefined;
    // Kept about a minute ahead while hidden, without an alarm call per file.
    if (Date.now() - this.#alarmAt > 20_000) {
      this.#alarmAt = Date.now();
      await Promise.resolve(this.deps.alarms?.create(FOLDER_BUBBLE_ALARM, { delayInMinutes: 1 })).catch(() => undefined);
    }
    if (this.#bubbleOff) return;
    this.#bubbleOff = true;
    await downloads.setUiOptions({ enabled: false }).catch(() => undefined);
  }

  /** Shows Chrome's download bubble again now: the copy was switched off, or the bubble's wait ran out. */
  async bubbleOn(): Promise<void> {
    if (this.#bubbleTimer) clearTimeout(this.#bubbleTimer);
    this.#bubbleTimer = undefined;
    this.#bubbleOff = false;
    this.#alarmAt = 0;
    await this.deps.downloads()?.setUiOptions?.({ enabled: true }).catch(() => undefined);
    await Promise.resolve(this.deps.alarms?.clear(FOLDER_BUBBLE_ALARM)).catch(() => undefined);
  }

  /** FOLDER_BUBBLE_ALARM went off in a worker that is still awake: a long pass keeps the bubble hidden; otherwise it is shown. */
  async bubbleAlarm(): Promise<void> {
    if (this.#hushed > 0) {
      this.#alarmAt = Date.now();
      await Promise.resolve(this.deps.alarms?.create(FOLDER_BUBBLE_ALARM, { delayInMinutes: 1 })).catch(() => undefined);
    } else await this.bubbleOn();
  }

  async #write(downloads: DownloadsApi, source: UrlSource, filename: string, options: { quiet?: boolean } = {}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
    let made: { url: string; release(): void };
    try {
      made = await (this.deps.urlFor ?? defaultUrlFor)(source);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    const { url, release } = made;
    // Events can arrive before download() answers with the id.
    const seen: DownloadDelta[] = [];
    let wake: (() => void) | undefined;
    const listener = (delta: DownloadDelta) => {
      seen.push(delta);
      wake?.();
    };
    downloads.onChanged.addListener(listener);
    if (options.quiet) await this.#hush(downloads, true);
    try {
      let id: number;
      try {
        id = await downloads.download({ url, filename, conflictAction: "overwrite", saveAs: false });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      const timeout = this.deps.timeoutMs ?? 120_000;
      let deadline = Date.now() + timeout;
      let received = -1;
      // Asked once at once (a small file is often done before its listener heard), then only now and then:
      // each search makes Chrome check every download's file on disk. The events say the rest.
      let ask = true;
      for (;;) {
        const mine = seen.filter((d) => d.id === id);
        const state = mine.map((d) => d.state?.current).filter(Boolean).at(-1);
        if (state === "complete") return { ok: true, id };
        if (state === "interrupted") return { ok: false, error: mine.map((d) => d.error?.current).filter(Boolean).at(-1) ?? "the download was interrupted" };
        if (ask) {
          ask = false;
          const [item] = await downloads.search({ id }).catch(() => []);
          if (item?.state === "complete") return { ok: true, id };
          if (item?.state === "interrupted") return { ok: false, error: item.error ?? "the download was interrupted" };
          // A large video still arriving is not stuck: the wait starts over while bytes come in.
          if (item?.bytesReceived !== undefined && item.bytesReceived > received) {
            received = item.bytesReceived;
            deadline = Date.now() + timeout;
          }
          if (Date.now() > deadline) {
            // Not left running in the background, to finish (or not) with nobody keeping track.
            await downloads.cancel?.(id).catch(() => undefined);
            return { ok: false, error: "the download did not finish" };
          }
        }
        await new Promise<void>((done) => {
          const timer = setTimeout(() => {
            ask = true;
            done();
          }, this.deps.pollMs ?? 12_000);
          wake = () => {
            clearTimeout(timer);
            done();
          };
        });
        wake = undefined;
      }
    } finally {
      if (options.quiet) await this.#hush(downloads, false);
      downloads.onChanged.removeListener(listener);
      release();
    }
  }
}

/** Where a pass writes: through downloads, or into the picked folder. */
interface Target {
  write(source: UrlSource, name: string): Promise<{ ok: true; id?: number } | { ok: false; error: string }>;
  /** Which of these written files are known to be gone from disk (by content hash). Unknown counts as there. */
  missing(entries: Array<[string, MirroredFile]>): Promise<Set<string>>;
  /** missing() costs the same for every file as for a few, so it is given them all rather than a sample. */
  asksAll?: boolean;
  /** Deletes the file; true when it did. */
  remove(entry: MirroredFile): Promise<boolean>;
  /** Drops an older download of this file from the browser's list (never `keep`, the new one). */
  forget(entry: MirroredFile, keep: number | undefined): Promise<void>;
}

/** The downloads under Downloads/<folder>, directly in it, by their full path in either slash. */
const folderRegex = (folder: string) => `(^|[\\\\/])${folder.split("/").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\\\/]")}[\\\\/][^\\\\/]+$`;

function downloadsTarget(downloads: DownloadsApi, folder: string, write: Target["write"]): Target {
  const depth = folder.split("/").length + 1;
  return {
    write,
    asksAll: true,
    /*
     * The downloads API's `exists`, in one search for the whole folder: in
     * Chrome every search makes it check every download's file on disk.
     * Chrome (tried in Chrome 158): about three seconds after a search
     * `exists` turns false for the files deleted by hand; at start it checks
     * them all. So a deletion shows from the pass after the one whose search
     * noticed it. Firefox (read in its source) looks at the disk only when
     * its own downloads panel or Library shows the download, so there
     * `exists: true` may be old news and "Write everything again" stays the
     * sure way back. A file whose download the browser forgot (history
     * cleared) cannot be asked about and counts as there.
     */
    async missing(entries) {
      const gone = new Set<string>();
      if (!entries.length) return gone;
      const items = await downloads.search({ filenameRegex: folderRegex(folder), exists: false }).catch(() => []);
      if (!items.length) return gone;
      const byName = new Map(entries.map(([hash, entry]) => [entry.name, [hash, entry] as const]));
      for (const item of items) {
        if (item.exists !== false || !item.filename) continue;
        const found = byName.get(slashed(item.filename).split("/").slice(-depth).join("/"));
        if (!found) continue;
        const [hash, entry] = found;
        // An older download of the same path (one written over since) says nothing about the file now there.
        if (entry.downloadId === undefined || entry.downloadId === item.id) gone.add(hash);
      }
      return gone;
    },
    // Only a download that is really this file: an old id can name another one (downloadFor).
    async remove(entry) {
      const id = await downloadFor(downloads, entry);
      if (id === undefined) return false;
      await downloads.removeFile(id).catch(() => undefined);
      await downloads.erase({ id }).catch(() => undefined);
      return true;
    },
    async forget(entry, keep) {
      if (entry.downloadId === undefined) return;
      const [item] = await downloads.search({ id: entry.downloadId }).catch(() => []);
      if (item && item.id !== keep && sameFile(item.filename, entry.name)) await downloads.erase({ id: item.id }).catch(() => undefined);
    },
  };
}

function directoryTarget(dir: DirectoryLike): Target {
  return {
    async write(source, name) {
      try {
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write("text" in source ? source.text : source.blob);
        await writable.close();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    // Unlike downloads, a folder can be asked. Only "not found" means gone; any other refusal says nothing about the file.
    async missing(entries) {
      const gone = new Set<string>();
      for (const [hash, entry] of entries)
        await dir.getFileHandle(entry.name).catch((error: unknown) => {
          if ((error as { name?: unknown } | undefined)?.name === "NotFoundError") gone.add(hash);
        });
      return gone;
    },
    remove: (entry) => dir.removeEntry(entry.name).then(() => true, () => false),
    forget: async () => undefined,
  };
}

/**
 * What library.json was written from, cheaply: a 64-bit hash per record,
 * added up, so neither a sorted copy of the library nor one long text of it
 * is made on every pass. Any change to a record changes it; a library.json
 * written by an older version (a SHA-256 there) is written once more.
 */
export function recordsSignature(captures: readonly Capture[]): string {
  let a = 0;
  let b = 0;
  for (const capture of captures) {
    const text = JSON.stringify(capture);
    let h1 = 0x811c9dc5;
    let h2 = 0x9747b28c;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
      h2 ^= h2 >>> 13;
    }
    a = (a + (h1 >>> 0)) >>> 0;
    b = (b + (h2 >>> 0)) >>> 0;
  }
  return `r2:${captures.length}:${a.toString(16)}:${b.toString(16)}`;
}
