import type { RemovedPictures } from "./removed";
import { type CaptureContext, type CaptureSource, saveDraft, sha256Hex, sniffMimeType, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import { addTags, normalizeTag } from "./edit";
import { importLibrary, importLibraryFolder, isLibraryJson, type ImportResult } from "./portable";
import { openZipEntry, zipEntries } from "./zip-read";

/**
 * Bulk import of a meme pile that already exists: files, a folder, or a zip
 * of either (a phone's camera-roll export, a Discord favourites download, a
 * Telegram Desktop chat export). Each file is hashed and stored like a save,
 * so exact copies collapse into one item; near copies are grouped later by
 * the variant hashing every new item gets. Folder names become tags, words in
 * file names become searchable text, and a Telegram export's message text
 * becomes the caption. Animations are stored as they are (GIF, MP4, WebM).
 */

export const IMPORT_SITE = "import";
/** Same limit as a save from a page. */
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

/** One file to import; `path` is relative to what the user picked ("reactions/yes/ok.gif"). */
export interface ImportSource {
  path: string;
  file: Blob;
}

export interface BulkProgress {
  total: number;
  done: number;
  added: number;
  duplicates: number;
  skipped: number;
  failed: number;
  /** The file being read. */
  current?: string;
}

export interface BulkResult extends BulkProgress {
  /** Ids of items that are new to the library, for AI tagging. */
  addedIds: string[];
  /** One line per file left out, with the reason. */
  notes: string[];
  /** Library exports and template packs found among the files. */
  libraries: ImportResult[];
  cancelled: boolean;
  /** Pictures left out because the person removed them from the library earlier. */
  removed: number;
}

export interface BulkOptions {
  onProgress?: (progress: BulkProgress) => void;
  signal?: AbortSignal;
  /** Files read at once; hashing is the slow part. */
  concurrency?: number;
  /**
   * Files imported before on this device, by name, size and date. One still
   * in the library is counted as already kept without reading it again, so
   * running the same folder again (with a few new files) takes seconds.
   */
  seen?: SeenFiles;
  /** Pictures the person removed: left out, and counted in `removed`. */
  removed?: RemovedPictures;
  /** Bring back removed pictures too: the person asked for them. */
  again?: boolean;
}

/** What earlier imports on this device read: a file's key (seenKey) and the content hash it had. */
export interface SeenFiles {
  get(keys: readonly string[]): Promise<Map<string, string>>;
  add(entries: ReadonlyArray<readonly [key: string, contentHash: string]>): Promise<void>;
}

/** A file's identity without reading it: its path, size and, for a picked file, when it last changed. */
export function seenKey(path: string, size: number, lastModified?: number): string {
  return `${path}\u0000${size}\u0000${lastModified ?? ""}`;
}

const SKIP_NAMES = /(^|\/)(\.|__MACOSX\/|Thumbs\.db$|desktop\.ini$)/i;
const ZIP = /\.zip$/i;
const MEDIA_TYPES = /^(image\/(gif|png|jpeg|webp|avif)|video\/(mp4|webm))$/;

/** Folder names that say where a file sat, not what it is. */
const NOT_TAGS = new Set([
  "downloads", "download", "desktop", "documents", "pictures", "photos", "images", "image", "img", "imgs",
  "memes", "meme", "gifs", "gif", "videos", "video", "media", "files", "file", "misc", "other", "others",
  "new folder", "untitled folder", "saved", "camera", "camera roll", "dcim", "100apple", "screenshots",
  "export", "exports", "backup", "tmp", "temp", "unsorted", "favorites", "favourites", "reactions",
  // Telegram Desktop export folders
  "video_files", "animations", "stickers", "round_video_messages", "voice_messages",
]);

const isNoiseFolder = (name: string) =>
  NOT_TAGS.has(name) || /^chatexport[_ -]/i.test(name) || /^\d{2,4}([-_. ]\d{1,2}){0,2}$/.test(name) || name.length > 40;

/** Tags from the folders a file sits in, below the folder the user picked. */
export function tagsFromPath(path: string): string[] {
  const folders = path.split("/").filter(Boolean).slice(1, -1);
  const tags = folders
    .map((f) => normalizeTag(f.replace(/[_]+/g, " ")))
    .filter((t) => t && !isNoiseFolder(t) && !isNoiseFolder(t.replace(/ /g, "_")));
  return [...new Set(tags)];
}

/** The folder path below the root, for the item's caption ("reactions/yes"), if any. */
export function folderOf(path: string): string | undefined {
  const folders = path.split("/").filter(Boolean).slice(1, -1);
  return folders.length ? folders.join("/") : undefined;
}

const CAMERA_NAME = /^(img|dsc|dscn|dcim|pxl|mvimg|vid|mov|photo|image|screenshot|screen shot|screen recording|signal|whatsapp image|whatsapp video|giphy|tenor|download|file|unnamed|untitled|ezgif|tumblr|imgur|sticker|animation|video)(\b|_)/i;

/** Searchable words from a file name, unless it is a camera or app name ("IMG_1234", a hash). */
export function wordsFromName(path: string): string | undefined {
  const base = path.split("/").at(-1) ?? "";
  const stem = base.replace(/\.[a-z0-9]{2,5}$/i, "");
  if (CAMERA_NAME.test(stem)) return undefined;
  const words = stem
    .replace(/[_\-.+]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/\s+/)
    .filter((w) => w && !/^\d+$/.test(w) && !/^[0-9a-f]{6,}$/i.test(w) && !/^[a-z0-9]{16,}$/i.test(w) && !/^\(\d+\)$/.test(w));
  const letters = words.join("").replace(/[^\p{L}]/gu, "").length;
  return letters >= 3 ? words.join(" ").slice(0, 200) : undefined;
}

const fileUrl = (path: string) => `file:///${path.split("/").filter(Boolean).map(encodeURIComponent).join("/")}`;

// ---- Telegram Desktop exports ----------------------------------------------

type TelegramText = string | Array<string | { text?: string }>;
interface TelegramMessage {
  text?: TelegramText;
  photo?: string;
  file?: string;
  from?: string;
}

const flattenText = (t: TelegramText | undefined) =>
  (typeof t === "string" ? t : (t ?? []).map((p) => (typeof p === "string" ? p : (p.text ?? ""))).join("")).trim();

/**
 * Message text and sender per media file of a Telegram Desktop export
 * (result.json, "Machine-readable JSON"), keyed by the file's path in the
 * import. Saved Messages and chats with friends are where people keep memes.
 */
export function telegramCaptions(resultJsonPath: string, json: unknown): Map<string, { caption?: string; author?: string }> {
  const out = new Map<string, { caption?: string; author?: string }>();
  const dir = resultJsonPath.includes("/") ? resultJsonPath.slice(0, resultJsonPath.lastIndexOf("/") + 1) : "";
  const collect = (messages: unknown) => {
    if (!Array.isArray(messages)) return;
    for (const m of messages as TelegramMessage[]) {
      const media = m.photo ?? m.file;
      if (typeof media !== "string" || media.startsWith("(")) continue; // "(File not included...)"
      const caption = flattenText(m.text);
      out.set(dir + media, { ...(caption ? { caption: caption.slice(0, 1000) } : {}), ...(m.from ? { author: m.from } : {}) });
    }
  };
  const root = json as { messages?: unknown; chats?: { list?: Array<{ messages?: unknown }> } };
  collect(root?.messages);
  for (const chat of root?.chats?.list ?? []) collect(chat.messages);
  return out;
}

// ---- zips -----------------------------------------------------------------

/** A file of the import that is read only when its turn comes (a file inside a zip). */
interface Pending {
  path: string;
  size: number;
  open: () => Promise<Blob>;
  /** seenKey; a file inside a zip is known by the zip's own date. */
  key: string;
}

const lastModifiedOf = (file: Blob) => (typeof File !== "undefined" && file instanceof File ? file.lastModified : undefined);
const pending = (s: ImportSource): Pending => ({ path: s.path, size: s.file.size, open: async () => s.file, key: seenKey(s.path, s.file.size, lastModifiedOf(s.file)) });

export type Expanded = { kind: "files"; files: Pending[] } | { kind: "library"; zip: Blob };

/**
 * A zip's media files, each read from the zip only when imported, or the
 * whole zip when it is a GonnaKeepThis export or pack. Only the zip's
 * directory is read here, so a zip of several gigabytes opens like a small
 * one (see zip-read.ts).
 */
export async function expandZip(zipPath: string, file: Blob): Promise<Expanded> {
  const entries = await zipEntries(file);
  if (entries.some((e) => e.name === "library.json")) return { kind: "library", zip: file };
  const root = zipPath.replace(/\.zip$/i, "");
  const wanted = entries.filter((e) => !e.name.endsWith("/") && !SKIP_NAMES.test(e.name));
  // Zipping a folder usually puts everything under that folder's name; the
  // zip's own name already stands for it.
  const tops = new Set(wanted.map((e) => (e.name.includes("/") ? e.name.slice(0, e.name.indexOf("/")) : "")));
  const strip = tops.size === 1 && !tops.has("") ? [...tops][0]!.length + 1 : 0;
  const zipDate = lastModifiedOf(file);
  const files = wanted.map((e) => {
    const path = `${root}/${e.name.slice(strip)}`;
    return { path, size: e.size, open: () => openZipEntry(file, e), key: seenKey(path, e.size, zipDate) };
  });
  return { kind: "files", files };
}

// ---- the import -----------------------------------------------------------

/**
 * Imports files into the library. Zips are opened, result.json files are read
 * for Telegram captions, and everything that is not a picture or video the
 * browser can show is left out with a note. Safe to run twice.
 */
export async function importFiles(storage: StorageProvider, input: ImportSource[], options: BulkOptions = {}): Promise<BulkResult> {
  const result: BulkResult = {
    total: 0,
    done: 0,
    added: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
    addedIds: [],
    notes: [],
    libraries: [],
    cancelled: false,
    removed: 0,
  };
  const report = (current?: string) => options.onProgress?.({ ...pick(result), ...(current ? { current } : {}) });
  const skip = (path: string, why: string) => {
    result.skipped += 1;
    result.notes.push(`${path}: ${why}`);
  };

  // 1. Open zips, find Telegram metadata, drop junk.
  const sources: Pending[] = [];
  const captions = new Map<string, { caption?: string; author?: string }>();
  for (const source of input) {
    if (options.signal?.aborted) break;
    if (SKIP_NAMES.test(source.path)) continue;
    if (ZIP.test(source.path)) {
      report(source.path);
      try {
        const expanded = await expandZip(source.path, source.file);
        if (expanded.kind === "library") result.libraries.push(await importLibrary(storage, expanded.zip));
        else sources.push(...expanded.files.filter((f) => !SKIP_NAMES.test(f.path)));
      } catch (error) {
        result.failed += 1;
        result.notes.push(`${source.path}: ${error instanceof Error ? error.message : "not a readable zip"}`);
      }
      continue;
    }
    sources.push(pending(source));
  }
  // 1a. A folder holding a library.json is a Folder copy (or an unzipped
  // export): it comes back whole, tags and all, not as plain files.
  for (const json of sources.filter((s) => /(^|\/)library\.json$/.test(s.path))) {
    if (options.signal?.aborted) break;
    const text = await (await json.open()).text().catch(() => "");
    if (!isLibraryJson(text)) continue;
    const dir = json.path.slice(0, -"library.json".length);
    const members = sources.filter((s) => s !== json && s.path.startsWith(dir));
    report(json.path);
    try {
      result.libraries.push(await importLibraryFolder(storage, text, await Promise.all(members.map((m) => m.open()))));
    } catch (error) {
      result.failed += 1;
      result.notes.push(`${json.path}: ${error instanceof Error ? error.message : "could not be read"}`);
    }
    for (const done of [json, ...members]) sources.splice(sources.indexOf(done), 1);
  }

  const kept: Pending[] = [];
  for (const source of sources) {
    if (/(^|\/)result\.json$/.test(source.path)) {
      try {
        for (const [k, v] of telegramCaptions(source.path, JSON.parse(await (await source.open()).text()))) captions.set(k, v);
      } catch {
        // Not a Telegram export; nothing to learn from it.
      }
      continue;
    }
    kept.push(source);
  }
  result.total = kept.length;
  report();

  // 1b. Files an earlier import read, still in the library: already kept, nothing to read.
  const known = options.seen && storage.capturesWithHash ? await options.seen.get(kept.map((k) => k.key)).catch(() => new Map<string, string>()) : new Map<string, string>();
  const learned: Array<[string, string]> = [];

  // 2. Store each file, a few at a time. Two copies of one file in flight
  // at once would both look new, so saves of the same bytes take turns.
  // Files hash in parallel but join the queue in input order, so the copy
  // listed first is always the one kept (its folder, its name).
  const turns = new Map<string, Promise<unknown>>();
  let queued: Promise<void> = Promise.resolve();
  let next = 0;
  const worker = async () => {
    while (next < kept.length && !options.signal?.aborted) {
      const source = kept[next++]!;
      const order = { after: queued, done: () => {} };
      const own = new Promise<void>((resolve) => (order.done = resolve));
      queued = Promise.all([order.after, own]).then(() => undefined);
      report(source.path);
      try {
        const hash = known.get(source.key);
        const kept = hash ? (await storage.capturesWithHash!(hash)).length > 0 : false;
        if (hash && (kept || !options.again)) {
          // In line like any other file, so the order rule below still holds.
          await order.after;
          order.done();
          // Read before and no longer in the library: the person removed it.
          if (kept) result.duplicates += 1;
          else result.removed += 1;
        } else {
          const stored = await importOne(storage, source, captions.get(source.path), result, skip, turns, order, options.again ? undefined : options.removed);
          if (stored) learned.push([source.key, stored]);
        }
      } catch (error) {
        result.failed += 1;
        result.notes.push(`${source.path}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        order.done();
      }
      result.done += 1;
      report();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 3) }, worker));
  if (learned.length) await options.seen?.add(learned).catch(() => undefined);
  result.cancelled = !!options.signal?.aborted;
  report();
  return result;
}

async function importOne(
  storage: StorageProvider,
  { path, size, open }: Pending,
  telegram: { caption?: string; author?: string } | undefined,
  result: BulkResult,
  skip: (path: string, why: string) => void,
  turns: Map<string, Promise<unknown>>,
  order: { after: Promise<void>; done: () => void },
  removed?: RemovedPictures,
): Promise<string | undefined> {
  if (size === 0) return void skip(path, "empty file");
  if (size > MAX_IMPORT_BYTES) return void skip(path, `over ${MAX_IMPORT_BYTES / 1024 / 1024} MB`);
  const file = await open();
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const type = sniffMimeType(head);
  if (type === "image/heic") return void skip(path, "HEIC photo; browsers cannot show it, export it as JPEG first");
  if (!type || !MEDIA_TYPES.test(type)) return void skip(path, "not a picture or video");

  const folder = folderOf(path);
  const source: CaptureSource = {
    site: IMPORT_SITE,
    permalink: fileUrl(path),
    originalMediaUrl: fileUrl(path),
    ...(folder ? { community: folder } : {}),
    ...(telegram?.author ? { author: telegram.author } : {}),
    nsfw: false,
  };
  const words = wordsFromName(path);
  const context: CaptureContext = {
    replies: [],
    ...(words ? { mediaText: words } : {}),
    ...(telegram?.caption ? { caption: telegram.caption } : {}),
  };
  const bytes = await file.arrayBuffer();
  const hash = await sha256Hex(bytes);
  if (removed && storage.capturesWithHash && (await removed.has([hash])).size && !(await storage.capturesWithHash(hash)).length) {
    await order.after;
    order.done();
    result.removed += 1;
    return hash;
  }
  const store = async () => {
    const saved = await saveDraft({ file: new Blob([bytes], { type }), source, context }, storage);
    const tags = tagsFromPath(path);
    if (tags.length && tags.some((t) => !saved.capture.user.tags.includes(t))) {
      await updateCapture(storage, saved.capture.id, (c) => addTags(c, tags));
    }
    return saved;
  };
  // Every earlier file has queued its save (or dropped out) before this one does.
  await order.after;
  const turn = (turns.get(hash) ?? Promise.resolve()).catch(() => undefined).then(store);
  turns.set(hash, turn);
  order.done();
  const saved = await turn;
  if (turns.get(hash) === turn) turns.delete(hash);
  if (saved.status === "saved") {
    result.added += 1;
    result.addedIds.push(saved.capture.id);
  } else {
    result.duplicates += 1;
  }
  return hash;
}

const pick = (r: BulkResult): BulkProgress => ({
  total: r.total,
  done: r.done,
  added: r.added,
  duplicates: r.duplicates,
  skipped: r.skipped,
  failed: r.failed,
});
