import { type CaptureContext, knownOriginal, type MediaCandidate } from "@gonnakeepthis/core";
import { parsePermalink } from "./permalink";
import { ABOVE_LIMIT, POST_REPLY_LIMIT } from "./thread";
import { vReddItAddress, vReddItId } from "./video";

/**
 * Finding media in new Reddit's page (recorded fixtures in fixtures/recorded).
 *
 * Posts and comments are light-DOM custom elements (shreddit-post,
 * shreddit-comment), and replies are nested inside their parent comment.
 * Images are plain <img>. GIFs and videos are <shreddit-player> elements whose
 * <video> lives in the player's shadow root, so every walk up the tree here
 * crosses shadow boundaries, and a player stands for its video.
 *
 * Old Reddit (old.reddit.com) is a different page: posts and comments are
 * div.thing elements (class "link" or "comment") carrying data-permalink,
 * data-fullname (t3_/t1_ ids), data-author and, for a post, data-url (the
 * linked file). An image or GIF post shows its file in the expando under
 * the title (div.media-preview: an <a> to the file around a preview <img>,
 * or a looping <video> for a GIF); the 70 px thumbnail beside the title is
 * not a candidate. Comments there show pictures as links, which the
 * right-click "Keep this" takes.
 */

const MEDIA_HOSTS = /(^|\.)(redd\.it|redditmedia\.com|giphy\.com)$/;
/** Hosts that serve avatars, icons and awards rather than content. */
// Any letter before .thumbs: an animated profile picture came from b.thumbs (seen live 2026-12-09).
const CHROME_HOSTS = /^(styles\.redditmedia\.com|www\.redditstatic\.com|emoji\.redditmedia\.com|[a-z]\.thumbs\.redditmedia\.com)$/;
const MIN_SIZE = 64;

const CONTAINERS = "shreddit-comment, shreddit-post";
/** Old Reddit's posts and comments. */
const OLD_CONTAINERS = "div.thing.link, div.thing.comment";
/** Where old Reddit shows a post's own picture or GIF: the expando, never the thumbnail. */
const OLD_MEDIA = ".expando, .media-preview, .media-preview-content, .media-gallery";

const isOld = (owner: Element | null | undefined): boolean => !!owner && owner.classList.contains("thing");
const isOldComment = (owner: Element | null | undefined): boolean => isOld(owner) && owner!.classList.contains("comment");
const PLAYERS = "shreddit-player, shreddit-player-2";

/** The parent element, stepping from a shadow root to its host. */
function composedParent(node: Node): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode() as Partial<ShadowRoot>;
  return root.host ?? null;
}

function composedClosest(el: Element, selector: string): Element | null {
  for (let current: Element | null = el; current; current = composedParent(current)) {
    if (current.matches(selector)) return current;
  }
  return null;
}

function mediaHostUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw, "https://www.reddit.com");
    if (!MEDIA_HOSTS.test(url.hostname) || CHROME_HOSTS.test(url.hostname)) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * The URL a player plays. A GIF player sits inside a link to the full GIF
 * (external-preview.redd.it/<hash>.gif?...&s=<signature>), which is better
 * than the small MP4 the player streams. A Reddit-hosted video streams in
 * pieces (an HLS playlist); it stands as https://v.redd.it/<id>, and keeping
 * it finds one file for it (lib/save.ts). Other streams are skipped.
 */
function playerUrl(player: Element): string | undefined {
  const src =
    player.getAttribute("src") ??
    player.querySelector("source")?.getAttribute("src") ??
    player.shadowRoot?.querySelector("video")?.currentSrc;
  const link = composedClosest(player, "a[href]")?.getAttribute("href");
  const linked = mediaHostUrl(link);
  if (linked && /\.gif$/i.test(new URL(linked).pathname)) return linked;
  if (!src || /\.m3u8|\.mpd/i.test(src) || src.startsWith("blob:")) {
    const id = vReddItId(src) ?? vReddItId(player.getAttribute("caption-url") ?? undefined);
    return id ? vReddItAddress(id) : undefined;
  }
  return mediaHostUrl(src);
}

function bigEnough(el: Element): boolean {
  const w = Number(el.getAttribute("width")) || (el as HTMLImageElement).naturalWidth || el.clientWidth;
  const h = Number(el.getAttribute("height")) || (el as HTMLImageElement).naturalHeight || el.clientHeight;
  // Unknown size (not laid out yet) counts as big enough; avatars declare theirs.
  if (!w && !h) return true;
  return (w || MIN_SIZE) >= MIN_SIZE && (h || MIN_SIZE) >= MIN_SIZE;
}

/** The comment or post element that owns a media element, across shadow roots. */
export function ownerOf(el: Element): Element | null {
  return composedClosest(el, CONTAINERS) ?? el.closest(OLD_CONTAINERS);
}

/** Old Reddit: a picture or GIF in a post's expando (see the note at the top). */
function oldCandidate(el: Element): MediaCandidate | undefined {
  // Pictures inside a self-post's or a comment's text (.md) are not the post's media: left to the general picker.
  if (!el.closest(OLD_MEDIA) || el.closest("a.thumbnail, .md")) return undefined;
  const video = el.closest("video");
  if (video) {
    if (!bigEnough(video)) return undefined;
    const url = playerUrl(video);
    return url && !vReddItId(url) ? { element: video, url } : undefined;
  }
  if (el.tagName !== "IMG" || !bigEnough(el)) return undefined;
  const img = el as HTMLImageElement;
  // The link around the preview names the full file.
  const linked = mediaHostUrl(img.closest("a[href]")?.getAttribute("href"));
  const url = linked && /\.(gif|jpe?g|png|webp)$/i.test(new URL(linked).pathname) ? linked : mediaHostUrl(img.currentSrc || img.getAttribute("src"));
  return url ? { element: img, url } : undefined;
}

/**
 * New Reddit's lightbox (a picture opened full size): the full file in a
 * zoomable-img, inside .lightboxed-content while it shows. Hidden, the same
 * copy only repeats the post's picture.
 */
function lightboxCandidate(el: Element): MediaCandidate | undefined {
  if (el.tagName !== "IMG" || !el.closest("zoomable-img, .lightboxed-content, shreddit-media-lightbox")) return undefined;
  if (el.closest(".lightboxed-content.hidden") || !bigEnough(el)) return undefined;
  const img = el as HTMLImageElement;
  const url = mediaHostUrl(img.currentSrc || img.getAttribute("src"));
  return url ? { element: img, url } : undefined;
}

/**
 * Reddit's media viewer (reddit.com/media?url=<file>): one picture or GIF on
 * a page of its own, outside any post. The address it names is the full file
 * (a GIF's .gif rather than the MP4 the page may play), so that is what is kept.
 */
export function mediaViewerUrl(doc: Document): string | undefined {
  try {
    const page = new URL(doc.URL);
    if (!/(^|\.)reddit\.com$/.test(page.hostname) || !/^\/media\/?$/.test(page.pathname)) return undefined;
    return mediaHostUrl(page.searchParams.get("url"));
  } catch {
    return undefined;
  }
}

/** On the media viewer, the picture or player showing the file. */
function viewerCandidate(el: Element, url: string): MediaCandidate | undefined {
  const player = composedClosest(el, `${PLAYERS}, video`);
  if (player) return bigEnough(player) ? { element: player, url } : undefined;
  if (el.tagName !== "IMG") return undefined;
  const img = el as HTMLImageElement;
  if (img.getAttribute("role") === "presentation" || !bigEnough(img)) return undefined;
  // The page's header has the user's avatar and icons; only the shown file counts.
  return mediaHostUrl(img.currentSrc || img.getAttribute("src")) ? { element: img, url } : undefined;
}

/**
 * The element as a saveable candidate, or undefined if it is not post or
 * comment media. Anything inside a player (its shadow <video>, its poster)
 * resolves to the player element.
 */
export function candidateFor(el: Element): MediaCandidate | undefined {
  const owner = ownerOf(el);
  if (!owner) {
    const viewer = mediaViewerUrl(el.ownerDocument);
    return viewer ? viewerCandidate(el, viewer) : lightboxCandidate(el);
  }
  if (isOld(owner)) return oldCandidate(el);
  const shown = lightboxCandidate(el);
  if (shown) return shown;
  const player = composedClosest(el, PLAYERS);
  if (player) {
    const url = playerUrl(player);
    if (!url || !bigEnough(player)) return undefined;
    return vReddItId(url) ? { element: player, url, video: true } : { element: player, url };
  }
  if (el.tagName !== "IMG") return undefined;
  const img = el as HTMLImageElement;
  // Blurred backdrops and error placeholders repeat the real image (the lightbox's copy is taken above while it shows).
  if (img.getAttribute("role") === "presentation" || img.closest(".lightboxed-content")) return undefined;
  if (!bigEnough(img)) return undefined;
  const url = mediaHostUrl(img.currentSrc || img.getAttribute("src"));
  return url ? { element: img, url } : undefined;
}

export function findMedia(root: ParentNode): MediaCandidate[] {
  const out: MediaCandidate[] = [];
  const seen = new Set<Element>();
  for (const el of root.querySelectorAll(`img, video, ${PLAYERS}`)) {
    const candidate = candidateFor(el);
    if (candidate && !seen.has(candidate.element)) {
      seen.add(candidate.element);
      out.push(candidate);
    }
  }
  return out;
}

export interface Location {
  permalink: string;
  postId?: string;
  commentId?: string;
}

/** Where a media element lives: its comment, else its post, else the current page. */
export function locate(el: Element, pageUrl: string): Location | undefined {
  const owner = ownerOf(el);
  if (isOld(owner)) {
    const raw = owner!.getAttribute("data-permalink");
    const parsed = parsePermalink(raw ? new URL(raw, "https://www.reddit.com").toString() : pageUrl);
    if (!parsed) return undefined;
    const permalink = new URL(raw ?? pageUrl, "https://www.reddit.com").toString();
    const commentId = isOldComment(owner) ? (owner!.getAttribute("data-fullname")?.replace(/^t1_/, "") ?? parsed.commentId) : undefined;
    return commentId ? { permalink, postId: parsed.postId, commentId } : { permalink, postId: parsed.postId };
  }
  const raw = owner?.getAttribute("permalink");
  const permalink = raw ? new URL(raw, "https://www.reddit.com").toString() : pageUrl;
  const parsed = parsePermalink(permalink);
  if (!parsed) return undefined;
  if (owner?.tagName.toLowerCase() === "shreddit-comment") {
    const thing = owner.getAttribute("thingid")?.replace(/^t1_/, "");
    const commentId = thing || parsed.commentId;
    return commentId ? { permalink, postId: parsed.postId, commentId } : { permalink, postId: parsed.postId };
  }
  return { permalink, postId: parsed.postId };
}

/**
 * The media id Reddit uses as a key in media_metadata, read from a preview
 * URL: preview.redd.it/abc123.png -> "abc123", and with a title slug
 * preview.redd.it/some-title-v0-abc123.png -> "abc123". Giphy comments show
 * an opaque external-preview hash that is not a media_metadata key.
 */
export function mediaIdFromUrl(url: string): string | undefined {
  try {
    const name = new URL(url).pathname.split("/").pop() ?? "";
    const stem = name.replace(/\.[a-z0-9]+$/i, "");
    if (stem.startsWith("giphy-")) return `giphy|${stem.slice(6)}`;
    const last = stem.split("-").pop();
    return last || undefined;
  } catch {
    return undefined;
  }
}

/**
 * preview.redd.it/[<slug>-v0-]<id>.<ext>?width=... -> i.redd.it/<id>.<ext>,
 * the full-size original. i.redd.it serves only the bare id: with the slug it
 * answers 403. Other hosts are returned unchanged, because their previews are
 * signed and cannot be rewritten.
 */
export function previewToOriginal(url: string): string {
  return url.includes("://preview.redd.it/") ? (knownOriginal(url) ?? url) : url;
}

/** The best original the page itself reveals, without the thread JSON. */
export function originalFromDom(candidate: MediaCandidate): string {
  const owner = ownerOf(candidate.element);
  // Old Reddit's post names the file it links to.
  if (isOld(owner) && !isOldComment(owner)) {
    const href = owner!.getAttribute("data-url");
    if (href && /^https:\/\/i\.redd\.it\//.test(href) && /\.(gif|jpe?g|png|webp)$/i.test(href)) return href;
  }
  if (owner?.tagName.toLowerCase() === "shreddit-post") {
    // Image and GIF posts name their original file directly.
    const href = owner.getAttribute("content-href");
    const type = owner.getAttribute("post-type");
    if (href && (type === "image" || type === "gif") && new URL(href).hostname === "i.redd.it") return href;
  }
  return previewToOriginal(candidate.url);
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() || undefined;

/** A comment's own text, without the text of its nested replies. */
function commentText(comment: Element): string | undefined {
  const id = comment.getAttribute("thingid");
  return id ? text(comment.querySelector(`[id="${id}-comment-rtjson-content"]`)) : undefined;
}

const score = (el: Element) => Number.parseInt(el.getAttribute("score") ?? "", 10);

function topTexts(comments: Element[], limit: number): string[] {
  return comments
    .sort((a, b) => (score(b) || 0) - (score(a) || 0))
    .map(commentText)
    .filter((t): t is string => Boolean(t))
    .slice(0, limit);
}

export interface DomContext {
  context: CaptureContext;
  author?: string;
}

/**
 * The conversation around a media element as the page shows it: the post
 * title, the comment it replied to (or the post title for a top-level
 * comment), the highest-scored replies that are loaded, and the owner's score.
 * Used when the thread JSON is unavailable, as it is for logged-out visitors.
 */
export function contextFromDom(el: Element, replyLimit = 5): DomContext {
  const owner = ownerOf(el);
  const doc = el.ownerDocument;
  if (!owner) return { context: { replies: [] } };
  if (isOld(owner)) return oldContext(owner, doc, replyLimit);
  const isComment = owner.tagName.toLowerCase() === "shreddit-comment";
  const postId = isComment ? owner.getAttribute("postid") : owner.id;
  const post = (postId && doc.querySelector(`shreddit-post[id="${postId}"]`)) || (isComment ? doc.querySelector("shreddit-post") : owner);
  const postTitle = post?.getAttribute("post-title") ?? undefined;

  const context: CaptureContext = { replies: [] };
  if (postTitle) context.postTitle = postTitle;
  const ownScore = score(owner);
  if (Number.isFinite(ownScore)) context.score = ownScore;

  if (isComment) {
    const id = owner.getAttribute("thingid");
    const caption = commentText(owner);
    if (caption) context.caption = caption;
    const parentId = owner.getAttribute("parentid");
    const parent = parentId ? doc.querySelector(`shreddit-comment[thingid="${parentId}"]`) : null;
    const parentText = parent ? commentText(parent) : postTitle;
    if (parentText) context.parentText = parentText;
    const above: string[] = [];
    for (let up = parent; up && above.length < ABOVE_LIMIT; ) {
      const upId = up.getAttribute("parentid");
      up = upId ? doc.querySelector(`shreddit-comment[thingid="${upId}"]`) : null;
      const said = up ? commentText(up) : undefined;
      if (said) above.push(said);
    }
    if (above.length) context.above = above;
    const postText = text(post?.querySelector('[slot="text-body"]'));
    if (postText) context.postText = postText;
    if (id) context.replies = topTexts([...owner.querySelectorAll(`shreddit-comment[parentid="${id}"]`)], replyLimit);
  } else {
    // The post's own text (text posts, galleries with a description).
    const body = text(post?.querySelector('[slot="text-body"]'));
    if (body) context.caption = body;
    context.replies = topTexts([...doc.querySelectorAll('shreddit-comment[depth="0"]')], Math.max(replyLimit, POST_REPLY_LIMIT));
  }

  const author = owner.getAttribute("author");
  return author && author !== "[deleted]" ? { context, author } : { context };
}

/** Old Reddit: a comment's own words (its .md, not its replies'). */
const oldText = (thing: Element) => text(thing.querySelector(":scope > .entry .usertext-body .md"));
const oldScore = (thing: Element) => Number.parseInt(thing.getAttribute("data-score") ?? thing.querySelector(":scope > .entry .score.unvoted")?.getAttribute("title") ?? "", 10);
const oldReplies = (thing: Element | Document, limit: number) =>
  [...thing.querySelectorAll(thing instanceof Element ? ":scope > .child > .sitetable > .thing.comment" : ".commentarea > .sitetable > .thing.comment")]
    .sort((a, b) => (oldScore(b) || 0) - (oldScore(a) || 0))
    .map(oldText)
    .filter((t): t is string => Boolean(t))
    .slice(0, limit);

/** The same conversation as contextFromDom, read from old Reddit's page. */
function oldContext(owner: Element, doc: Document, replyLimit: number): DomContext {
  const comment = isOldComment(owner);
  const post = comment ? doc.querySelector("#siteTable > .thing.link, .thing.link") : owner;
  const postTitle = text(post?.querySelector("a.title"));
  const context: CaptureContext = { replies: [] };
  if (postTitle) context.postTitle = postTitle;
  const ownScore = oldScore(owner);
  if (Number.isFinite(ownScore)) context.score = ownScore;
  const postText = text(post?.querySelector(".expando .usertext-body .md"));
  if (comment) {
    const caption = oldText(owner);
    if (caption) context.caption = caption;
    const parent = owner.parentElement?.closest(".thing.comment") ?? null;
    const parentText = parent ? oldText(parent) : postTitle;
    if (parentText) context.parentText = parentText;
    const above: string[] = [];
    for (let up = parent?.parentElement?.closest(".thing.comment") ?? null; up && above.length < ABOVE_LIMIT; up = up.parentElement?.closest(".thing.comment") ?? null) {
      const said = oldText(up);
      if (said) above.push(said);
    }
    if (above.length) context.above = above;
    if (postText) context.postText = postText;
    context.replies = oldReplies(owner, replyLimit);
  } else {
    if (postText) context.caption = postText;
    context.replies = oldReplies(doc, Math.max(replyLimit, POST_REPLY_LIMIT));
  }
  const author = owner.getAttribute("data-author");
  return author && author !== "[deleted]" ? { context, author } : { context };
}
