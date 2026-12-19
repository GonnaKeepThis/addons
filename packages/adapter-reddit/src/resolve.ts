import { type CaptureContext, knownOriginal, type MediaCandidate, type ResolvedCandidate } from "@gonnakeepthis/core";
import { contextFromDom, locate, mediaIdFromUrl, originalFromDom } from "./dom";
import { parsePermalink } from "./permalink";
import { POST_REPLY_LIMIT, readThread, type ThreadJson, threadJsonUrl } from "./thread";
import { ME_URL, usernameFrom } from "./saved";
import { packagedFiles, playerPlaylist, videoFromPost, vReddItId } from "./video";

/** Files to try for one video, at most (the worker's message check takes no more). */
export const MAX_FILES = 12;

export interface ResolveDeps {
  fetch: typeof fetch;
  pageUrl: string;
}

const refused = (status: number) => status === 401 || status === 403;

/**
 * Whether nobody is signed in to Reddit here. A visitor is shown only what
 * everybody can see, so a picture a visitor keeps is from no private
 * community, even though Reddit will not hand a visitor the thread that says
 * so. Asked only after the thread was refused. Someone signed in whose thread
 * was refused all the same stays unknown.
 */
async function isVisitor(fetchFn: typeof fetch): Promise<boolean> {
  try {
    const me = await fetchFn(ME_URL, { credentials: "include" });
    if (refused(me.status)) return true;
    return me.ok && !usernameFrom(await me.json());
  } catch {
    return false;
  }
}

/**
 * Resolves a candidate to its original file and thread context. Reads the
 * thread JSON with the user's own session; if that fails (logged-out visitors
 * get 403 on every .json URL), it saves the file with what the page shows, so
 * a save never depends on the JSON.
 */
export async function resolveCandidate(candidate: MediaCandidate, deps: ResolveDeps): Promise<ResolvedCandidate> {
  const where = locate(candidate.element, deps.pageUrl);
  const fallbackUrl = originalFromDom(candidate);
  const dom = contextFromDom(candidate.element);
  const permalink = where?.permalink ?? deps.pageUrl;
  const subreddit = /\/r\/([^/]+)/.exec(permalink)?.[1];

  // A Reddit video: the single files its player offers, then (below) the post's own files.
  const videoId = vReddItId(candidate.url);
  // Last, the player's own stream list: where the worker finds the picture and the sound as two files to join.
  const playlist = videoId ? playerPlaylist(candidate.element.getAttribute("src")) : undefined;
  const offered = videoId ? [...packagedFiles(candidate.element.getAttribute("packaged-media-json")).slice(0, MAX_FILES - 2), ...(playlist ? [playlist] : [])] : [];
  const base: ResolvedCandidate = {
    ...(offered.length ? { files: offered } : {}),
    source: {
      site: "reddit",
      permalink,
      originalMediaUrl: fallbackUrl,
      nsfw: false,
      ...(subreddit ? { community: subreddit } : {}),
      ...(dom.author ? { author: dom.author } : {}),
    },
    context: dom.context,
  };
  if (!where) return base;

  let json: ThreadJson;
  try {
    const response = await deps.fetch(threadJsonUrl(where.permalink), { credentials: "include" });
    if (!response.ok) return refused(response.status) && (await isVisitor(deps.fetch)) ? { ...base, source: { ...base.source, closed: false } } : base;
    json = (await response.json()) as ThreadJson;
  } catch {
    return base;
  }

  const target = readThread(json, where.commentId);
  if (!target) return base;

  const author = target.comment?.author ?? target.post.author;
  if (videoId) {
    // The video stays named by its id; the post's video files are more to try, when it is the post's.
    // Only the post's named file: the worker guesses Reddit's usual names by itself.
    const own = !where.commentId ? videoFromPost(target.post as never) : undefined;
    const named = own?.id === videoId ? own.files.slice(0, 1) : [];
    const files = [...new Set([...offered, ...named])].slice(0, MAX_FILES);
    return {
      ...(files.length ? { files } : {}),
      source: {
        site: "reddit",
        permalink: target.permalink,
        originalMediaUrl: candidate.url,
        community: target.post.subreddit,
        nsfw: target.nsfw,
        ...(target.closed === undefined ? {} : { closed: target.closed }),
        ...(author && author !== "[deleted]" ? { author } : {}),
      },
      context: target.context,
    };
  }
  const id = mediaIdFromUrl(candidate.url);
  const media = target.media.find((m) => m.id === id) ?? (target.media.length === 1 ? target.media[0] : undefined);
  // A link post to a GIF (giphy.com, i.redd.it) names the original in its own URL.
  const linked = !media && !where.commentId && target.post.url ? knownOriginal(target.post.url) : undefined;

  return {
    source: {
      site: "reddit",
      permalink: target.permalink,
      originalMediaUrl: media?.url ?? linked ?? fallbackUrl,
      community: target.post.subreddit,
      nsfw: target.nsfw,
      ...(target.closed === undefined ? {} : { closed: target.closed }),
      ...(author && author !== "[deleted]" ? { author } : {}),
    },
    context: media?.caption && !target.context.mediaText ? { ...target.context, mediaText: media.caption } : target.context,
  };
}

/**
 * Re-reads the thread a saved item came from, for tagging: comments keep
 * arriving after a save, and items saved before the context got richer
 * (post text, gallery captions, more comments) catch up. Undefined when the
 * thread cannot be read (logged out, deleted, offline); the stored context
 * then stands.
 */
export async function rereadContext(
  source: { permalink: string; originalMediaUrl?: string },
  fetchFn: typeof fetch,
): Promise<CaptureContext | undefined> {
  return (await rereadThread(source, fetchFn))?.context;
}

/**
 * The same reading, with what the thread says about its community: `closed`
 * when only invited people can see it (absent when Reddit does not say).
 * Tagging asks this right before anything is sent, so a keep from before the
 * add-on read the community type is still held back.
 */
export async function rereadThread(
  source: { permalink: string; originalMediaUrl?: string },
  fetchFn: typeof fetch,
): Promise<{ context: CaptureContext; closed?: boolean } | undefined> {
  const where = parsePermalink(source.permalink);
  if (!where) return undefined;
  let json: ThreadJson;
  try {
    const response = await fetchFn(threadJsonUrl(source.permalink), { credentials: "include" });
    if (!response.ok) return undefined;
    json = (await response.json()) as ThreadJson;
  } catch {
    return undefined;
  }
  const target = readThread(json, where.commentId);
  if (!target) return undefined;
  const id = source.originalMediaUrl ? mediaIdFromUrl(source.originalMediaUrl) : undefined;
  const media = target.media.find((m) => m.id === id) ?? (target.media.length === 1 ? target.media[0] : undefined);
  const context = media?.caption && !target.context.mediaText ? { ...target.context, mediaText: media.caption } : target.context;
  return { context, ...(target.closed === undefined ? {} : { closed: target.closed }) };
}

/**
 * Stored context updated with a fresh reading: what the thread says now
 * wins where it has something, and nothing stored is lost because a comment
 * was deleted since.
 */
export function mergeContext(stored: CaptureContext, fresh: CaptureContext): CaptureContext {
  const merged: CaptureContext = { ...stored };
  for (const key of ["postTitle", "caption", "mediaText", "parentText", "postText", "flair"] as const) {
    const value = fresh[key];
    if (value) merged[key] = value;
  }
  if (fresh.above?.length) merged.above = fresh.above;
  if (fresh.score !== undefined) merged.score = fresh.score;
  // The thread's current top replies first, then the stored ones it no longer shows.
  merged.replies = [...new Set([...fresh.replies, ...stored.replies])].slice(0, POST_REPLY_LIMIT);
  return merged;
}

/**
 * Better originals for a kept file, read from the thread it came from: the
 * Giphy GIF behind Reddit's proxied copy, or the i.redd.it file behind a
 * preview. Best first. Empty when the thread cannot be read (logged out:
 * Reddit answers 403) or names nothing better than what is kept.
 */
export async function originalsFromThread(
  source: { permalink: string; originalMediaUrl: string },
  fetchFn: typeof fetch,
): Promise<string[]> {
  const where = parsePermalink(source.permalink);
  if (!where) return [];
  let json: ThreadJson;
  try {
    const response = await fetchFn(threadJsonUrl(source.permalink), { credentials: "include" });
    if (!response.ok) return [];
    json = (await response.json()) as ThreadJson;
  } catch {
    return [];
  }
  const target = readThread(json, where.commentId);
  if (!target) return [];
  const id = mediaIdFromUrl(source.originalMediaUrl);
  const media = target.media.find((m) => m.id === id) ?? (target.media.length === 1 ? target.media[0] : undefined);
  // A link post (giphy.com, i.redd.it...) names its file in the post's own URL.
  const linked = !where.commentId && target.post.url ? knownOriginal(target.post.url) ?? target.post.url : undefined;
  if (!media) return linked && /^https:\/\/(i\.redd\.it|i\.giphy\.com)\//.test(linked) && linked !== source.originalMediaUrl ? [linked] : [];
  // Only real originals: Reddit's resized previews are what is being replaced.
  const original = (u: string) => /^https:\/\/(i\.redd\.it|i\.giphy\.com)\//.test(u);
  return [media.url, ...media.alternatives].filter((u) => original(u) && u !== source.originalMediaUrl);
}
