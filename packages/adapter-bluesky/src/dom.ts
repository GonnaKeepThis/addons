import { type CaptureContext, type MediaCandidate, mediaNear } from "@gonnakeepthis/core";

/**
 * Finding media in bsky.app (React Native Web; recorded fixtures in
 * fixtures/recorded). No shadow DOM. Every post, in a thread or a feed, is
 * wrapped in an element whose data-testid names its author:
 * "postThreadItem-by-<handle>" or "feedItem-by-<handle>".
 *
 * - Images are <img> on cdn.bsky.app: /img/feed_thumbnail/plain/<did>/<cid>@<fmt>.
 *   The full size is the same path under feed_fullsize.
 * - GIFs from the built-in picker (KLIPY, proxied by Bluesky) are a <video>
 *   with <source> children on k.gifs.bsky.app (webm, mp4); its aria-label is
 *   the GIF's title. The original GIF has the same path with the name the
 *   post record holds (the thread API gives it).
 * - Uploaded videos stream (HLS, blob: URLs) and are skipped.
 */

const ITEMS = '[data-testid^="postThreadItem-by-"], [data-testid^="feedItem-by-"]';
const IMAGE = /^\/img\/feed_(?:thumbnail|fullsize)\/plain\/(did:[a-z0-9:]+)\/([a-z0-9]+)(?:@[a-z]+)?$/i;
const GIF_HOST = "k.gifs.bsky.app";

export const ownerOf = (el: Element): Element | null => el.closest(ITEMS);

export interface PostRef {
  handle: string;
  /** Record key of the post: the last segment of its URL. */
  rkey: string;
  /** The author's DID when the page reveals it (image URLs carry it). */
  did?: string;
}

/** The author handle named by an item's data-testid. */
export function handleOf(item: Element): string | undefined {
  return /^(?:postThreadItem|feedItem)-by-(.+)$/.exec(item.getAttribute("data-testid") ?? "")?.[1];
}

/** Parses https://bsky.app/profile/<handle or did>/post/<rkey>. */
export function parsePostUrl(url: string): { actor: string; rkey: string } | undefined {
  try {
    const u = new URL(url, "https://bsky.app");
    if (u.hostname !== "bsky.app") return undefined;
    const m = /^\/profile\/([^/]+)\/post\/([a-z0-9]+)\/?$/i.exec(u.pathname);
    return m ? { actor: decodeURIComponent(m[1]!), rkey: m[2]! } : undefined;
  } catch {
    return undefined;
  }
}

export function imageParts(url: string): { did: string; cid: string } | undefined {
  try {
    const u = new URL(url);
    if (u.hostname !== "cdn.bsky.app") return undefined;
    const m = IMAGE.exec(u.pathname);
    return m ? { did: m[1]!, cid: m[2]! } : undefined;
  } catch {
    return undefined;
  }
}

/** The full-size JPEG of a feed image. JPEG because it posts anywhere; the CDN serves WebP otherwise. */
export function fullsizeImage(url: string): string | undefined {
  const parts = imageParts(url);
  return parts && `https://cdn.bsky.app/img/feed_fullsize/plain/${parts.did}/${parts.cid}@jpeg`;
}

/** The GIF picker's id segment: /ii/<id>/... on k.gifs.bsky.app or static.klipy.com. */
export function gifId(url: string): string | undefined {
  try {
    return /^\/ii\/([0-9a-f]+)\//.exec(new URL(url).pathname)?.[1];
  } catch {
    return undefined;
  }
}

/** The best file a GIF <video> offers by itself: its WebM, else its MP4. */
function gifVideoUrl(video: Element): string | undefined {
  const sources = [video.getAttribute("src"), ...[...video.querySelectorAll("source")].map((s) => s.getAttribute("src"))];
  const urls = sources.filter((s): s is string => !!s && s.startsWith(`https://${GIF_HOST}/`));
  return urls.find((u) => u.endsWith(".webm")) ?? urls[0];
}

/** The post a media element belongs to, from its item's own link, else the page URL. */
export function locate(el: Element, pageUrl: string): PostRef | undefined {
  const item = ownerOf(el);
  if (!item) return undefined;
  const handle = handleOf(item);
  if (!handle) return undefined;
  const did = [...item.querySelectorAll("img")].map((img) => imageParts(img.getAttribute("src") ?? "")).find(Boolean)?.did;
  // The timestamp links to the post itself. Quoted posts link elsewhere and
  // carry their own author, so only links under this item's author count.
  for (const a of item.querySelectorAll("a[href]")) {
    const ref = parsePostUrl(a.getAttribute("href") ?? "");
    if (ref && ref.actor === handle) return did ? { handle, rkey: ref.rkey, did } : { handle, rkey: ref.rkey };
  }
  // The thread's focused post has no link to itself: it is the page.
  const page = parsePostUrl(pageUrl);
  if (page && page.actor === handle) return did ? { handle, rkey: page.rkey, did } : { handle, rkey: page.rkey };
  return undefined;
}

export const postUrl = (ref: PostRef) => `https://bsky.app/profile/${ref.handle}/post/${ref.rkey}`;

export function candidateFor(target: Element): MediaCandidate | undefined {
  if (!ownerOf(target)) return undefined;
  // A GIF's "Pause GIF" button lies over the whole video: the pointer is on it, not on the video.
  const el = mediaNear(target, (m) => (m.tagName === "VIDEO" ? !!gifVideoUrl(m) : !!imageParts((m as HTMLImageElement).currentSrc || m.getAttribute("src") || "")), ITEMS) ?? target;
  const video = el.closest("video") ?? (el.tagName === "VIDEO" ? el : null);
  if (video) {
    const url = gifVideoUrl(video);
    return url ? { element: video, url } : undefined;
  }
  if (el.tagName !== "IMG") return undefined;
  const src = (el as HTMLImageElement).currentSrc || el.getAttribute("src") || "";
  // Avatars and link-card thumbnails use other paths.
  return imageParts(src) ? { element: el, url: src } : undefined;
}

export function findMedia(root: ParentNode): MediaCandidate[] {
  const out: MediaCandidate[] = [];
  for (const el of root.querySelectorAll("img, video")) {
    const c = candidateFor(el);
    if (c) out.push(c);
  }
  return out;
}

/** The best original the page itself reveals, without the API. */
export function originalFromDom(candidate: MediaCandidate): string {
  return fullsizeImage(candidate.url) ?? candidate.url;
}

const clean = (text: string | null | undefined) => text?.replace(/\s+/g, " ").trim() || undefined;

/**
 * What the page shows about a media element: the post's text (as the
 * caption), the alt text or GIF title, and the like count. Parent and
 * replies come from the API; the page lays them out without structure.
 */
export function contextFromDom(el: Element): { context: CaptureContext; author?: string } {
  const item = ownerOf(el);
  const context: CaptureContext = { replies: [] };
  if (!item) return { context };
  const text = clean(item.querySelector('[data-testid="postText"], div[data-word-wrap]')?.textContent);
  if (text) context.caption = text;
  const label = clean(el.getAttribute("aria-label") ?? el.getAttribute("alt"));
  if (label) context.mediaText = label;
  const likes = Number.parseInt(item.querySelector('[data-testid="likeCount"]')?.textContent ?? "", 10);
  if (Number.isFinite(likes)) context.score = likes;
  const author = handleOf(item);
  return author ? { context, author } : { context };
}
