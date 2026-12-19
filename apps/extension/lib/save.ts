import { guessFiles, guessSound, hlsAudio, hlsVariants, pickVariant, singleFileOf, vReddItId } from "@gonnakeepthis/adapter-reddit";
import { type Capture, type CaptureContext, type CaptureSource, saveDraft, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import { withNotForAi } from "@gonnakeepthis/library";
import type { SaveRequest, SaveResponse } from "./messages";
import { joinTracks } from "./mp4-join";

/** Larger files are refused: a reaction is rarely over a few MB, and a stray video should not fill the disk. */
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;

const tooBig = (bytes: number) => `the file is ${Math.round(bytes / 1024 / 1024)} MB; the limit is ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB`;
/** More than the limit came in, with no size said up front (or a wrong one). */
const TOO_BIG_STREAM = `the file is over ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB, the limit`;

/** The words a failed keep shows, for what goes wrong most: said plainly, with what to do. */
export const FAILURE = {
  offline: "this device is offline; keep it again once it's back online",
  blocked: "the site did not let the extension download it",
  full: "there is no room left on this device; free some disk space, then keep it again",
  timeout: "the download took more than a minute; try again on a faster connection",
} as const;

/** A site's refusal in words, with its code for a report. */
export function httpFailure(status: number): string {
  if (status === 401 || status === 403) return `the site refused the download (HTTP ${status})`;
  if (status === 404 || status === 410) return `the file is no longer on the site (HTTP ${status})`;
  if (status === 429) return "the site asked to slow down; try again in a minute (HTTP 429)";
  if (status >= 500) return `the site had a problem; try again later (HTTP ${status})`;
  return `the download failed (HTTP ${status})`;
}

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** Storage that is full says so in different words per browser and per layer (IndexedDB, Dexie, the file store). */
export function isStorageFull(error: unknown): boolean {
  for (let e = error as { name?: string; message?: string; inner?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 4; depth++) {
    if (e.name === "QuotaExceededError" || /quota|disk is full|no space|NS_ERROR_FILE_NO_DEVICE_SPACE/i.test(`${e.name ?? ""} ${e.message ?? ""}`)) return true;
    e = (e.inner ?? e.cause) as typeof e;
  }
  return false;
}

/** What a failure while storing a keep says: plain words for a full disk, the error's own otherwise. */
export function storeFailure(error: unknown): string {
  if (isStorageFull(error)) return FAILURE.full;
  return error instanceof Error ? error.message : String(error);
}

/**
 * The body, counted as it arrives: a missing or wrong content-length cannot
 * slip a file past the limit, and the download stops at the limit instead of
 * filling memory first.
 */
async function readCapped(response: Response): Promise<{ ok: true; file: Blob } | { ok: false; error: string }> {
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  const reader = response.body?.getReader();
  if (!reader) {
    const file = await response.blob();
    return file.size > MAX_DOWNLOAD_BYTES ? { ok: false, error: TOO_BIG_STREAM } : { ok: true, file };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, error: TOO_BIG_STREAM };
    }
    chunks.push(value);
  }
  return { ok: true, file: new Blob(chunks as BlobPart[], { type }) };
}

export type Download =
  | { ok: true; file: Blob }
  /**
   * `blocked`: the request never got an answer the extension may read (a
   * CORS refusal shows up as a network error) or the server wants the
   * page's cookies. Fetching from inside the page may still work.
   */
  | { ok: false; error: string; blocked?: boolean };

/** Downloads a media file without cookies, within the size limit. */
export async function downloadMedia(address: string, fetchFn: typeof fetch = fetch): Promise<Download> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { ok: false, error: "not a web address" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "not a web address" };
  try {
    const response = await fetchFn(url, { credentials: "omit", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) {
      const blocked = response.status === 401 || response.status === 403;
      return { ok: false, error: httpFailure(response.status), ...(blocked ? { blocked } : {}) };
    }
    const declared = Number(response.headers.get("content-length"));
    if (declared > MAX_DOWNLOAD_BYTES) return { ok: false, error: tooBig(declared) };
    return await readCapped(response);
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") return { ok: false, error: FAILURE.timeout };
    // A network error looks the same whether the site refused or the device is offline; the browser knows which.
    if (offline()) return { ok: false, error: FAILURE.offline };
    if (error instanceof TypeError) return { ok: false, error: FAILURE.blocked, blocked: true };
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const looksLikeVideo = (b: Blob) => !b.type.startsWith("text/") && b.size > 0;

/** Tries addresses in order and keeps the first that downloads as media. */
export async function firstFile(urls: readonly string[], fetchFn: typeof fetch): Promise<{ url: string; file: Blob } | { error: string }> {
  let error = "no file to try";
  for (const url of urls) {
    const got = await downloadMedia(url, fetchFn);
    if (got.ok && looksLikeVideo(got.file)) return { url, file: got.file };
    error = got.ok ? "got a web page instead of the video" : got.error;
  }
  return { error };
}

/** What a Reddit video's stream list names: one picture file, and its sound files (`sound` undefined: the list could not be read). */
interface StreamFiles {
  picture?: string;
  sound?: string[];
}

const readText = (url: string, fetchFn: typeof fetch) =>
  fetchFn(url, { credentials: "omit", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
    .then((r) => (r.ok ? r.text() : ""))
    .catch(() => "");

/** The list names a sound, but not as one file: Reddit's usual names are tried. */
const NAMED_ELSEWHERE = "";

/** Reads a v.redd.it HLS playlist: the single MP4 behind its picture, and behind its best sound rendition. */
async function streamFiles(hls: string, fetchFn: typeof fetch): Promise<StreamFiles> {
  const master = await readText(hls, fetchFn);
  if (!master.includes("#EXTM3U")) return {};
  const out: StreamFiles = { sound: [] };
  const variant = pickVariant(hlsVariants(master, hls));
  if (variant) {
    const picture = singleFileOf(await readText(variant.url, fetchFn), variant.url);
    if (picture) out.picture = picture;
  }
  // The best sound only: one more small request, not one per rendition.
  const [best] = hlsAudio(master, hls);
  if (best) {
    const file = singleFileOf(await readText(best, fetchFn), best);
    out.sound = [file ?? NAMED_ELSEWHERE];
  }
  return out;
}

export interface VideoFile {
  url: string;
  file: Blob;
  /** The video has no sound at all (its stream names none), so its silence needs no saying. */
  noSound?: boolean;
}

/**
 * One file for a Reddit video, which the page streams in pieces: the single
 * files the page offered (Reddit's packaged MP4s, which carry the sound),
 * else the picture file behind the stream (or Reddit's usual names for it)
 * joined with the sound file behind the stream. `offered` may also name the
 * player's own stream list (an .m3u8) and picture files on v.redd.it. When the sound cannot be had, the
 * picture alone comes. `sound: false` skips the sound (the GIF maker).
 */
export async function redditVideoFile(id: string, offered: readonly string[], fetchFn: typeof fetch, options: { sound?: boolean } = {}): Promise<VideoFile | { error: string }> {
  const lists = offered.filter((u) => /\.m3u8(\?|$)/i.test(u));
  // On v.redd.it itself a file is the picture track alone; the whole video is offered elsewhere (packaged-media).
  const pictures = offered.filter((u) => !lists.includes(u) && /^https?:\/\/v\.redd\.it\//i.test(u));
  const files = offered.filter((u) => !lists.includes(u) && !pictures.includes(u));
  const first = await firstFile(files, fetchFn);
  if ("file" in first) return first;
  if (options.sound === false) {
    // The picture alone is wanted: a named picture file needs no reading of the stream.
    const named = await firstFile(pictures, fetchFn);
    if ("file" in named) return named;
  }
  let stream: StreamFiles = {};
  for (const list of [...lists, `https://v.redd.it/${id}/HLSPlaylist.m3u8`]) {
    stream = await streamFiles(list, fetchFn);
    if (stream.picture || stream.sound) break;
  }
  const rest = [...new Set([...(stream.picture ? [stream.picture] : []), ...pictures, ...guessFiles(id)])];
  const got = await firstFile(rest, fetchFn);
  if (!("file" in got)) return { error: "Reddit did not hand over a file for this video" };
  if (options.sound === false) return got;
  if (stream.sound && !stream.sound.length) return { ...got, noSound: true };
  // Named by the stream, else (the list unread, or naming pieces) by Reddit's usual names.
  const named = (stream.sound ?? []).filter(Boolean);
  for (const address of named.length ? named : guessSound(id)) {
    const sound = await downloadMedia(address, fetchFn);
    if (!sound.ok || !looksLikeVideo(sound.file) || got.file.size + sound.file.size > MAX_DOWNLOAD_BYTES) continue;
    const joined = joinTracks(new Uint8Array(await got.file.arrayBuffer()), new Uint8Array(await sound.file.arrayBuffer()));
    if (joined) return { url: got.url, file: new Blob([joined as Uint8Array<ArrayBuffer>], { type: "video/mp4" }) };
    break;
  }
  return got;
}

/**
 * Whether a video file has a sound track: an MP4 or WebM handler/track of
 * the sound kind. Undefined when the file is not a video or cannot be told.
 */
export async function videoHasSound(file: Blob): Promise<boolean | undefined> {
  if (!/^video\/|^application\/octet-stream$|^$/.test(file.type)) return undefined;
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, MAX_DOWNLOAD_BYTES)).arrayBuffer());
  const at = (i: number, text: string) => {
    for (let k = 0; k < text.length; k++) if (bytes[i + k] !== text.charCodeAt(k)) return false;
    return true;
  };
  // MP4: a 'hdlr' box names its track's handler 8 bytes on: 'soun' for sound, 'vide' for picture.
  let mp4 = false;
  for (let i = 0; i + 16 < bytes.length; i++) {
    if (bytes[i] !== 0x68 || !at(i, "hdlr")) continue;
    mp4 = true;
    if (at(i + 12, "soun")) return true;
  }
  if (mp4) return false;
  return undefined;
}

/**
 * Downloads what a source names: a file, or for a Reddit video (named
 * https://v.redd.it/<id>) one file found for it. `url` is the file that came.
 */
export async function downloadOriginal(address: string, fetchFn: typeof fetch = fetch, offered: readonly string[] = []): Promise<(Download & { ok: false }) | { ok: true; file: Blob; url: string; noSound?: boolean }> {
  const id = vReddItId(address);
  if (id && !/\.mp4(\?|$)|\/DASH_\d+$/i.test(address)) {
    const got = await redditVideoFile(id, offered, fetchFn);
    return "file" in got ? { ok: true, file: got.file, url: got.url, ...(got.noSound ? { noSound: true } : {}) } : { ok: false, error: got.error };
  }
  const got = await firstFile(offered, fetchFn);
  if ("file" in got) return { ok: true, file: got.file, url: got.url };
  const download = await downloadMedia(address, fetchFn);
  return download.ok ? { ...download, url: address } : download;
}

export interface SaveOptions {
  /**
   * "link": keep the record and what `derive` makes from the file, not the
   * file. Only for sources the extension can fetch again by itself.
   */
  store?: "file" | "link";
  /** Runs with the downloaded file before it is dropped (link-only saves): thumbnail and hash. */
  derive?: (capture: Capture, file: Blob) => Promise<unknown>;
  /** The video has no sound to begin with: a keep without sound is then nothing to remark on. */
  noSound?: boolean;
  /** The person kept it "not for AI": the mark is on the keep before anything hears of it. */
  notForAi?: boolean;
}

/** Saves downloaded bytes with their context, after the checks every save gets. */
export async function saveFile(
  file: Blob,
  source: CaptureSource,
  context: CaptureContext,
  storage: StorageProvider,
  options: SaveOptions = {},
): Promise<SaveResponse> {
  try {
    if (file.size > MAX_DOWNLOAD_BYTES) return { ok: false, error: tooBig(file.size) };
    if (file.type.startsWith("text/html")) return { ok: false, error: "got a web page instead of the media file" };
    // A video found for a stream cannot be fetched again from its source's address: it is kept as a file.
    const store = vReddItId(source.originalMediaUrl) ? "file" : (options.store ?? "file");
    const result = await saveDraft({ file, source, context }, storage, { store });
    if (result.status === "saved" && result.capture.media.stored === "link") await options.derive?.(result.capture, file).catch(console.warn);
    // Marking a picture already kept is the same wish: this one is not for AI.
    const marked = options.notForAi ? { notForAi: true } : {};
    if (options.notForAi) await updateCapture(storage, result.capture.id, (c) => (c.user.notForAi ? c : withNotForAi(c, true)));
    if (result.status === "duplicate") return { ok: true, status: "duplicate", id: result.capture.id, newContext: result.newContext, ...marked };
    // Said only when the video came without its sound, so nothing promises sound.
    const silent = !options.noSound && result.capture.media.mimeType.startsWith("video/") && (await videoHasSound(file).catch(() => undefined)) === false;
    return { ok: true, status: "saved", id: result.capture.id, ...(silent ? { silent: true } : {}), ...marked };
  } catch (error) {
    return { ok: false, error: storeFailure(error) };
  }
}

/** Downloads the original file and saves it with its context. */
export async function handleSave(
  request: SaveRequest,
  storage: StorageProvider,
  fetchFn: typeof fetch = fetch,
  options: SaveOptions = {},
): Promise<SaveResponse> {
  // Read by the page (decrypted there, or behind the site's login): there is nothing to fetch again, so it is kept as a file.
  if (request.bytes) {
    const file = await fetchFn(request.bytes).then((r) => r.blob()).catch(() => undefined);
    if (!file?.size) return { ok: false, error: "the page could not hand over the file" };
    return saveFile(file, request.source, request.context, storage, { ...options, store: "file", ...(request.notForAi ? { notForAi: true } : {}) });
  }
  const download = await downloadOriginal(request.source.originalMediaUrl, fetchFn, request.files);
  if (!download.ok) return { ok: false, error: download.error };
  return saveFile(download.file, request.source, request.context, storage, { ...options, ...(request.notForAi ? { notForAi: true } : {}), ...(download.noSound ? { noSound: true } : {}) });
}
