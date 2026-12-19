import { itemFromThread, ME_URL, nameFromPermalink, readSavedPage, type SavedItem, savedUrl, threadJsonUrl, usernameFrom, vReddItId } from "@gonnakeepthis/adapter-reddit";
import { type CaptureSource, sha256Hex, type StorageProvider } from "@gonnakeepthis/core";
import type { BulkProgress, BulkResult, RemovedPictures, SeenFiles } from "@gonnakeepthis/library";
import { downloadMedia, redditVideoFile, saveFile } from "./save";

/**
 * Brings a person's Reddit saved posts and comments into the library, read
 * with their own Reddit sign-in. Slow on purpose: one Reddit page every few
 * seconds and one file at a time, so an import of a thousand saves looks like
 * someone scrolling, not a bot. Reports in the import's own shapes
 * (BulkProgress, BulkResult), so the import's screens show it unchanged.
 */

export interface RedditSavedDeps {
  storage: StorageProvider;
  fetch?: typeof fetch;
  /** Waits; tests pass one that returns at once. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** What earlier runs on this device brought in (item + file -> content hash). */
  seen?: SeenFiles;
  signal?: AbortSignal;
  onProgress?: (progress: RedditProgress) => void;
  /** Who is signed in, as soon as that is known. */
  onUser?: (user: string) => void;
  /** Each picture new to the library, as it lands. */
  onAdded?: (id: string) => void;
  /** Items per Reddit page (Reddit allows up to 100). */
  pageSize?: number;
  /**
   * Stop after the first page that holds something an earlier run brought
   * in: what follows is older and already here. For the check for new saves.
   */
  untilKnown?: boolean;
  /**
   * Instead of the saved list: these permalinks (from Reddit's data request,
   * which reaches past the list's 1,000), each read on its own. Ones an
   * earlier run brought in are passed over without asking Reddit.
   */
  links?: readonly string[];
  /**
   * Pictures the person removed from the library. They are left out, like
   * anything an earlier run brought in that is no longer in the library.
   */
  removed?: RemovedPictures;
  /** Bring back what the person removed too: they asked for it, by hand. */
  again?: boolean;
}

export interface RedditProgress extends BulkProgress {
  /** Saved items read so far, and whether more pages follow. */
  read: number;
  more: boolean;
}

export type RedditSavedResult =
  | { ok: false; reason: "signed-out" | "unreachable"; detail?: string }
  | ({ ok: true; user: string; read: number; textOnly: number; gone: number; elsewhere: string[]; capped: boolean } & BulkResult);

/** Between two Reddit pages. */
export const PAGE_PAUSE_MS = 3000;
/** Between two file downloads from Reddit's media hosts. */
export const FILE_PAUSE_MS = 400;
/** Reddit's listings end after about this many items. */
export const REDDIT_LIST_CAP = 1000;
const MAX_PAGES = 12;
const SLOW_DOWN_TRIES = 3;

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

export const redditSeenKey = (item: Pick<SavedItem, "name">, index: number) => `reddit:${item.name}#${index}`;

/** Reads JSON from reddit.com with the person's sign-in; waits and tries again when Reddit asks to slow down. */
async function readJson(url: string, deps: Required<Pick<RedditSavedDeps, "fetch" | "sleep">> & { signal?: AbortSignal }): Promise<{ ok: true; json: unknown } | { ok: false; status: number; detail: string }> {
  // Called on its own: a fetch called as a method of `deps` throws "Illegal invocation" in a worker.
  const fetchFn = deps.fetch;
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetchFn(url, { credentials: "include", headers: { accept: "application/json" }, ...(deps.signal ? { signal: deps.signal } : {}) });
    } catch (error) {
      return { ok: false, status: 0, detail: error instanceof Error ? error.message : String(error) };
    }
    if (response.status === 429 && attempt < SLOW_DOWN_TRIES) {
      const wait = Number(response.headers.get("retry-after")) || 60;
      await deps.sleep(Math.min(wait, 300) * 1000, deps.signal);
      if (deps.signal?.aborted) return { ok: false, status: 0, detail: "stopped" };
      continue;
    }
    if (!response.ok) return { ok: false, status: response.status, detail: `HTTP ${response.status}` };
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) return { ok: false, status: response.status, detail: "Reddit answered with a page, not data" };
    try {
      return { ok: true, json: await response.json() };
    } catch {
      return { ok: false, status: response.status, detail: "Reddit's answer was not readable" };
    }
  }
}

/** Who is signed in to Reddit in this browser, or why that is unknown. */
export async function redditUser(fetchFn: typeof fetch = fetch): Promise<{ ok: true; user: string } | { ok: false; reason: "signed-out" | "unreachable"; detail?: string }> {
  const me = await readJson(ME_URL, { fetch: fetchFn, sleep: defaultSleep });
  if (!me.ok) return me.status === 401 || me.status === 403 ? { ok: false, reason: "signed-out" } : { ok: false, reason: "unreachable", detail: me.detail };
  const user = usernameFrom(me.json);
  return user ? { ok: true, user } : { ok: false, reason: "signed-out" };
}

export async function bringRedditSaved(deps: RedditSavedDeps): Promise<RedditSavedResult> {
  const fetchFn = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const signal = deps.signal;
  const io = { fetch: fetchFn, sleep, ...(signal ? { signal } : {}) };

  const who = await redditUser(fetchFn);
  if (!who.ok) return who;
  deps.onUser?.(who.user);

  const result: Extract<RedditSavedResult, { ok: true }> = {
    ok: true,
    user: who.user,
    read: 0,
    textOnly: 0,
    gone: 0,
    elsewhere: [],
    capped: false,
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
  let more = true;
  const report = (current?: string) =>
    deps.onProgress?.({
      total: result.total,
      done: result.done,
      added: result.added,
      duplicates: result.duplicates,
      skipped: result.skipped,
      failed: result.failed,
      read: result.read,
      more,
      ...(current ? { current } : {}),
    });
  const learned: Array<[string, string]> = [];
  const inLibrary = async (hash: string) => (deps.storage.capturesWithHash ? (await deps.storage.capturesWithHash(hash)).length > 0 : false);
  /** Brought in before: true when it is to be passed over, counted as already kept or as removed by the person. */
  const passOver = async (hash: string | undefined) => {
    if (!hash || !deps.storage.capturesWithHash) return false;
    if (await inLibrary(hash)) {
      result.duplicates += 1;
      return true;
    }
    if (deps.again) return false;
    result.removed += 1;
    return true;
  };
  const removed = deps.again ? undefined : deps.removed;

  let after: string | undefined;
  const links = deps.links ? [...new Set(deps.links)] : undefined;
  let linkAt = 0;
  if (links) result.total = links.length;
  let asked = 0;

  /** The next items: a page of the saved list, or one link's thread. Undefined: stop. */
  const nextItems = async (): Promise<SavedItem[] | undefined> => {
    if (!links) {
      if (asked >= MAX_PAGES) return undefined;
      if (asked++ > 0) await sleep(PAGE_PAUSE_MS, signal);
      if (signal?.aborted) return undefined;
      const answer = await readJson(savedUrl(who.user, after, deps.pageSize), io);
      if (!answer.ok) return stopped(answer.detail);
      const page = readSavedPage(answer.json);
      after = page.after;
      more = !!page.after && page.items.length > 0;
      return page.items;
    }
    // Links: those already brought in cost no request at all.
    while (linkAt < links.length && !signal?.aborted) {
      const link = links[linkAt++]!;
      more = linkAt < links.length;
      const name = nameFromPermalink(link);
      const hash = name && deps.seen ? (await deps.seen.get([redditSeenKey({ name }, 0)]).catch(() => new Map<string, string>())).values().next().value : undefined;
      if (await passOver(hash)) {
        result.read += 1;
        result.done += 1;
        report();
        continue;
      }
      if (asked++ > 0) await sleep(PAGE_PAUSE_MS, signal);
      if (signal?.aborted) return undefined;
      const answer = await readJson(threadJsonUrl(link), io);
      // Deleted posts and closed communities answer 403 or 404.
      if (!answer.ok && (answer.status === 403 || answer.status === 404)) return [{ kind: "post", name: name ?? link, permalink: link, nsfw: false, context: { replies: [] }, media: [], empty: "gone" }];
      if (!answer.ok) return stopped(answer.detail);
      const item = itemFromThread(answer.json, link);
      return [item ?? { kind: "post", name: name ?? link, permalink: link, nsfw: false, context: { replies: [] }, media: [], empty: "gone" }];
    }
    more = false;
    return undefined;
  };
  const stopped = (detail: string): undefined => {
    if (signal?.aborted) return undefined;
    // Some saves are in already; say where it stopped rather than fail the lot.
    result.notes.push(`Reddit stopped answering after ${result.read} items (${detail}).`);
    result.failed += 1;
    more = false;
    return undefined;
  };

  while (more && !signal?.aborted) {
    const items = await nextItems();
    if (!items) break;
    result.read += items.length;
    // A list page adds its pictures; a link was counted once already and adds a gallery's extra ones.
    result.total += items.reduce((n, i) => n + Math.max(1, i.media.length), 0) - (links ? items.length : 0);
    report();

    const known = deps.seen && deps.storage.capturesWithHash ? await deps.seen.get(items.flatMap((i) => i.media.map((_, n) => redditSeenKey(i, n)))).catch(() => new Map<string, string>()) : new Map<string, string>();
    if (deps.untilKnown && known.size) more = false;

    for (const item of items) {
      if (signal?.aborted) break;
      if (item.empty) {
        result.skipped += 1;
        result.done += 1;
        if (item.empty === "text") result.textOnly += 1;
        else if (item.empty === "gone") result.gone += 1;
        else if (item.link) result.elsewhere.push(item.link);
        result.notes.push(`${item.permalink}: ${item.empty === "text" ? "no picture in it" : item.empty === "gone" ? "deleted or removed" : `the picture is on ${hostOf(item.link)}`}`);
        report();
        continue;
      }
      for (const [index, media] of item.media.entries()) {
        if (signal?.aborted) break;
        report(item.context.postTitle ?? item.permalink);
        const key = redditSeenKey(item, index);
        if (await passOver(known.get(key))) {
          result.done += 1;
          report();
          continue;
        }
        await sleep(FILE_PAUSE_MS, signal);
        if (signal?.aborted) break;
        const stored = await bringOne(item, media.url, media.alternatives, media.caption, deps.storage, fetchFn, removed && (async (hash) => (await removed.has([hash])).size > 0 && !(await inLibrary(hash))));
        result.done += 1;
        if (stored.ok && stored.status === "removed") {
          learned.push([key, stored.hash]);
          result.removed += 1;
        } else if (stored.ok) {
          if (stored.hash) learned.push([key, stored.hash]);
          if (stored.status === "saved") {
            result.added += 1;
            result.addedIds.push(stored.id);
            deps.onAdded?.(stored.id);
          } else result.duplicates += 1;
        } else {
          result.failed += 1;
          result.notes.push(`${item.permalink}: ${stored.error}`);
        }
        report();
      }
    }
  }
  result.capped = !links && !more && result.read >= REDDIT_LIST_CAP - SAVED_SLACK;
  if (learned.length) await deps.seen?.add(learned).catch(() => undefined);
  result.cancelled = !!signal?.aborted;
  more = false;
  report();
  return result;
}

/** Reddit's cap is "about" 1,000: a list that ends this close to it probably goes on. */
const SAVED_SLACK = 5;

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "another site";
  } catch {
    return "another site";
  }
};

async function bringOne(
  item: SavedItem,
  url: string,
  alternatives: string[],
  caption: string | undefined,
  storage: StorageProvider,
  fetchFn: typeof fetch,
  wasRemoved?: (hash: string) => Promise<boolean>,
): Promise<{ ok: true; status: "saved" | "duplicate"; id: string; hash: string } | { ok: true; status: "removed"; hash: string } | { ok: false; error: string }> {
  let error = "no file";
  // A Reddit video comes as one file with its sound joined in, found once for all its addresses.
  const video = vReddItId(url) ? await redditVideoFile(vReddItId(url)!, [url, ...alternatives], fetchFn) : undefined;
  if (video && !("file" in video)) return { ok: false, error: video.error };
  for (const address of video ? [video.url] : [url, ...alternatives]) {
    const download = video ? { ok: true as const, file: video.file } : await downloadMedia(address, fetchFn);
    if (!download.ok) {
      error = download.error;
      continue;
    }
    if (wasRemoved) {
      const hash = await sha256Hex(download.file);
      if (await wasRemoved(hash)) return { ok: true, status: "removed", hash };
    }
    const source: CaptureSource = {
      site: "reddit",
      permalink: item.permalink,
      originalMediaUrl: address,
      nsfw: item.nsfw,
      ...(item.closed === undefined ? {} : { closed: item.closed }),
      ...(item.subreddit ? { community: item.subreddit } : {}),
      ...(item.author ? { author: item.author } : {}),
    };
    // A gallery picture's own caption says more than the post's body.
    const context = caption ? { ...item.context, caption } : item.context;
    const saved = await saveFile(download.file, source, context, storage);
    if (!saved.ok) {
      error = saved.error;
      continue;
    }
    const capture = await storage.getCapture(saved.id);
    return { ok: true, status: saved.status, id: saved.id, hash: capture?.contentHash ?? "" };
  }
  return { ok: false, error };
}
