import { originalsFromThread } from "@gonnakeepthis/adapter-reddit";
import {
  type Capture,
  type CaptureSource,
  compareMedia,
  hammingDistance,
  isLesserCopy,
  isRedditProxy,
  knownOriginal,
  loadMedia,
  mayHaveBetter,
  mediaInfoOf,
  replaceOriginal,
  type StorageProvider,
} from "@gonnakeepthis/core";
import { downloadMedia } from "./save";

/**
 * Original quality: an item kept from a site's lesser copy (Reddit's proxied
 * Giphy GIFs, previews, smaller Giphy/Tenor/Imgur renditions) gets its file
 * swapped for the original once the original can be found. Everything that
 * uses the file afterwards (download, drag, picker, folder copy, sync,
 * export) gets the better one, because it is simply the item's file.
 *
 * Runs in the background: when the worker wakes, every few hours, and when
 * the library opens. An item whose original cannot be found yet (Reddit's
 * thread data needs the user to be logged in) is tried again later, less
 * and less often.
 */

export const ORIGINALS_KEY = "gonnakeepthis:originals";

/** Per item: when the last try was, how many there were, and why the last one did not replace the file. */
export interface Attempt {
  at: string;
  tries: number;
  outcome: string;
}
export type Attempts = Record<string, Attempt>;

export interface OriginalsDeps {
  storage: StorageProvider;
  fetch?: typeof fetch;
  /** Perceptual hash of a still or the first frame; undefined when the file cannot be decoded here. */
  perceptualHash?: (file: Blob) => Promise<string | undefined>;
  loadAttempts: () => Promise<Attempts>;
  saveAttempts: (attempts: Attempts) => Promise<void>;
  now?: () => Date;
  /** A pause Reddit asked for (lib/reddit-pace.ts): the pass stops, and what it did not get to waits for the next. */
  paused?: () => Promise<{ why: string } | undefined>;
}

export interface FindOptions {
  /** Only these items; default: every item that is a lesser copy. */
  ids?: string[];
  /** Ignore the retry schedule (the user asked). */
  force?: boolean;
  limit?: number;
}

export type ItemOutcome =
  | { id: string; status: "replaced"; url: string; before: string }
  | { id: string; status: "kept"; why: string };

export interface FindReport {
  checked: number;
  replaced: number;
  items: ItemOutcome[];
}

/** Items looked at in one pass: each may read a Reddit thread, a few seconds apart. */
export const PER_PASS = 10;
const DAY = 24 * 60 * 60 * 1000;
/** 1, 2, 4... days between tries, at most a month. */
const retryAfter = (tries: number) => Math.min(30, 2 ** Math.max(0, tries - 1)) * DAY;
/** Bits of the 64-bit dHash two files of the same picture may differ by (recompression, resizing). */
const SAME_PICTURE = 10;

/** Addresses that may hold the original, best first. */
export async function originalCandidates(capture: Capture, fetchFn: typeof fetch): Promise<string[]> {
  const sources: CaptureSource[] = [capture.source, ...capture.sightings.map((s) => s.source)];
  const out: string[] = [];
  for (const source of sources) {
    const url = source.originalMediaUrl;
    if (!isLesserCopy(url)) continue;
    // Reddit's thread data names the file behind its proxy and previews.
    if (source.site === "reddit" && (isRedditProxy(url) || url.includes("://preview.redd.it/"))) {
      out.push(...(await originalsFromThread(source, fetchFn)));
    }
    const known = knownOriginal(url);
    if (known && known !== url) out.push(known);
  }
  return [...new Set(out)].filter((u) => u !== capture.source.originalMediaUrl);
}

/** Looks for better originals and swaps them in. */
export async function findOriginals(deps: OriginalsDeps, options: FindOptions = {}): Promise<FindReport> {
  const now = deps.now ?? (() => new Date());
  const fetchFn = deps.fetch ?? fetch;
  const attempts = await deps.loadAttempts();
  const wanted = options.ids ? new Set(options.ids) : undefined;
  const due = (c: Capture) => {
    if (options.force) return true;
    const last = attempts[c.id];
    return !last || now().getTime() - Date.parse(last.at) >= retryAfter(last.tries);
  };
  const all = await deps.storage.listCaptures();
  const todo = all
    .filter((c) => (!wanted || wanted.has(c.id)) && mayHaveBetter(c) && !(c.media.stored === "link" && c.media.sourceGoneAt) && due(c))
    .slice(0, options.limit ?? PER_PASS);

  const report: FindReport = { checked: 0, replaced: 0, items: [] };
  for (const capture of todo) {
    // Reddit asked for a pause: the rest of the batch would be refused too.
    if (await deps.paused?.()) break;
    report.checked++;
    let outcome: ItemOutcome;
    try {
      outcome = await upgradeOne(deps, capture, fetchFn, now);
    } catch (error) {
      outcome = { id: capture.id, status: "kept", why: error instanceof Error ? error.message : String(error) };
    }
    report.items.push(outcome);
    // Reddit asked to slow down in the middle of this one: it was not really tried.
    if (outcome.status === "kept" && (await deps.paused?.())?.why === "slow-down") break;
    if (outcome.status === "replaced") {
      report.replaced++;
      delete attempts[capture.id];
    } else {
      attempts[capture.id] = { at: now().toISOString(), tries: (attempts[capture.id]?.tries ?? 0) + 1, outcome: outcome.why };
    }
  }
  // Items that are gone, or no longer lesser copies, leave the schedule.
  const live = new Set(all.filter(mayHaveBetter).map((c) => c.id));
  for (const id of Object.keys(attempts)) if (!live.has(id)) delete attempts[id];
  await deps.saveAttempts(attempts);
  return report;
}

async function upgradeOne(deps: OriginalsDeps, capture: Capture, fetchFn: typeof fetch, now: () => Date): Promise<ItemOutcome> {
  const candidates = await originalCandidates(capture, fetchFn);
  if (candidates.length === 0) {
    const reddit = capture.source.site === "reddit" && isRedditProxy(capture.source.originalMediaUrl);
    return { id: capture.id, status: "kept", why: reddit ? "Reddit did not say where the original is (log in to Reddit)" : "no original found" };
  }
  let why = "no original found";
  for (const url of candidates) {
    const download = await downloadMedia(url, fetchFn);
    if (!download.ok) {
      why = `${new URL(url).hostname}: ${download.error}`;
      continue;
    }
    const bytes = new Uint8Array(await download.file.arrayBuffer());
    const info = mediaInfoOf(bytes, download.file.type);
    const verdict = compareMedia(capture.media, info);
    if (!verdict.better) {
      why = verdict.why;
      continue;
    }
    const file = new Blob([bytes], { type: info.mimeType });
    const hash = deps.perceptualHash ? await deps.perceptualHash(file).catch(() => undefined) : undefined;
    let known = capture.perceptualHash;
    if (!known && deps.perceptualHash) {
      const current = await loadMedia(deps.storage, capture);
      if (current.ok) known = await deps.perceptualHash(current.file).catch(() => undefined);
    }
    // Both readable and far apart: the thread named some other picture.
    if (hash && known && hammingDistance(hash, known) > SAME_PICTURE) {
      why = "the file found is a different picture";
      continue;
    }
    const result = await replaceOriginal(deps.storage, capture, file, url, { now, ...(hash ? { perceptualHash: hash } : {}) });
    if (result.status === "replaced") return { id: capture.id, status: "replaced", url, before: capture.source.originalMediaUrl };
    why = result.status === "exists" ? "the original is already in the library as another item" : "the item changed meanwhile";
    break;
  }
  return { id: capture.id, status: "kept", why };
}
