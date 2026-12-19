import type { CaptureContext } from "@gonnakeepthis/core";

/**
 * Parsing of Reddit's thread JSON (`<permalink>.json?raw_json=1`), checked
 * against JSON recorded logged in (fixtures/recorded/thread-*.json). Logged
 * out, Reddit answers every .json URL with 403. `raw_json=1` matters:
 * without it URLs come HTML-escaped.
 */

interface Thing<K extends string, D> {
  kind: K;
  data: D;
}
interface Listing<T> {
  kind: "Listing";
  data: { children: T[] };
}

interface MediaMetadataEntry {
  status?: string;
  e?: string; // "Image" | "AnimatedImage"
  m?: string; // MIME type
  s?: { u?: string; gif?: string; mp4?: string; x?: number; y?: number };
  ext?: string; // external URL, e.g. Giphy
}

export interface PostData {
  id: string;
  title: string;
  subreddit: string;
  permalink: string;
  author?: string;
  score?: number;
  over_18?: boolean;
  /** Who can see the community: "public", "restricted" (anyone reads, some post), "private", "employees_only", "gold_only", "user" (a profile). */
  subreddit_type?: string;
  url?: string;
  post_hint?: string;
  is_gallery?: boolean;
  /** The post's own text, for text posts and galleries with a description. */
  selftext?: string;
  /** The community's label on the post (flair), e.g. a show or a topic. */
  link_flair_text?: string | null;
  /** Per-picture captions of a gallery post. */
  gallery_data?: { items?: Array<{ media_id?: string; caption?: string }> };
  media_metadata?: Record<string, MediaMetadataEntry>;
}

export interface CommentData {
  id: string;
  body?: string;
  author?: string;
  score?: number;
  permalink?: string;
  parent_id?: string;
  replies?: Listing<Thing<string, unknown>> | "";
  media_metadata?: Record<string, MediaMetadataEntry>;
}

type PostThing = Thing<"t3", PostData>;
type CommentThing = Thing<"t1", CommentData>;

export type ThreadJson = [Listing<PostThing>, Listing<Thing<string, unknown>>];

/** A media file referenced from a post or comment. */
export interface MediaRef {
  /** Key in media_metadata, e.g. "abc123" or "giphy|xyz". */
  id: string;
  kind: "image" | "animated";
  /** Best original URL: the GIF for animations (it pastes anywhere), else the image, then MP4. */
  url: string;
  /** Fallback URLs in order of preference. */
  alternatives: string[];
  width?: number;
  height?: number;
  fromGiphy: boolean;
  /** The caption the poster gave this picture in a gallery. */
  caption?: string;
}

const isComment = (t: Thing<string, unknown>): t is CommentThing => t.kind === "t1";

const BASE = "https://www.reddit.com";

const MIME_EXTENSIONS: Record<string, string> = { "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

/**
 * The media of a post or comment from its `media_metadata`, as recorded
 * logged in (fixtures/recorded/thread-*.json):
 *
 * - Reddit-hosted images and GIFs are keyed by their media id, and `s.u` /
 *   `s.gif` are resized previews (`format=pjpg`, `width=...`). The original
 *   is i.redd.it/<id>.<type>, the same file the page links to.
 * - Giphy entries are keyed "giphy|<id>" and come back as
 *   `{ status: "invalid" }` with no URLs, so the key is all there is. The
 *   original is i.giphy.com/<id>.gif.
 */
export function mediaRefs(metadata: Record<string, MediaMetadataEntry> | undefined): MediaRef[] {
  if (!metadata) return [];
  const refs: MediaRef[] = [];
  for (const [id, entry] of Object.entries(metadata)) {
    const s = entry.s ?? {};
    if (id.startsWith("giphy|")) {
      const giphyId = id.slice("giphy|".length);
      if (!/^[A-Za-z0-9]+$/.test(giphyId)) continue;
      const alternatives = [s.gif, s.mp4].filter((u): u is string => Boolean(u));
      refs.push({ id, kind: "animated", url: `https://i.giphy.com/${giphyId}.gif`, alternatives, ...size(s), fromGiphy: true });
      continue;
    }
    if (entry.status && entry.status !== "valid") continue;
    const animated = entry.e === "AnimatedImage" || Boolean(s.gif || s.mp4);
    const ext = animated ? "gif" : entry.m ? MIME_EXTENSIONS[entry.m] : undefined;
    const original = ext && /^[a-z0-9]+$/i.test(id) ? `https://i.redd.it/${id}.${ext}` : undefined;
    // Without a known type, the best preview stands in: the GIF for animations (it pastes anywhere), else the image, then MP4.
    const candidates = [...new Set([original, s.gif, s.u, s.mp4, entry.ext].filter((u): u is string => Boolean(u)))];
    const [url, ...alternatives] = candidates;
    if (!url) continue;
    refs.push({ id, kind: animated ? "animated" : "image", url, alternatives, ...size(s), fromGiphy: false });
  }
  return refs;
}

const size = (s: { x?: number; y?: number }) => ({ ...(s.x ? { width: s.x } : {}), ...(s.y ? { height: s.y } : {}) });

/** The comment with this id and the comments above it, nearest first. */
function findComment(listing: Listing<Thing<string, unknown>>, id: string): { comment: CommentData; ancestors: CommentData[] } | undefined {
  const walk = (children: Thing<string, unknown>[], ancestors: CommentData[]): { comment: CommentData; ancestors: CommentData[] } | undefined => {
    for (const child of children) {
      if (!isComment(child)) continue;
      if (child.data.id === id) return { comment: child.data, ancestors };
      const replies = child.data.replies;
      if (replies && typeof replies === "object") {
        const found = walk(replies.data.children, [child.data, ...ancestors]);
        if (found) return found;
      }
    }
    return undefined;
  };
  return walk(listing.data.children, []);
}

/**
 * A comment's own words: the body minus the media Reddit writes into it
 * ("![gif](giphy|id)", a bare preview or i.redd.it link). Empty for a
 * comment that is only a picture, and for deleted or removed ones.
 */
export function words(body: string | undefined): string | undefined {
  const text = body?.replace(/!\[[^\]]*\]\([^)]*\)|https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  return text && text !== "[deleted]" && text !== "[removed]" ? text : undefined;
}

function topReplies(comment: CommentData, limit: number): string[] {
  const replies = comment.replies;
  if (!replies || typeof replies !== "object") return [];
  return replies.data.children
    .filter(isComment)
    .map((c) => c.data)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .map((c) => words(c.body))
    .filter((w): w is string => Boolean(w))
    .slice(0, limit);
}

export interface ThreadTarget {
  post: PostData;
  /** Present when the media sits in a comment. */
  comment?: CommentData;
  context: CaptureContext;
  media: MediaRef[];
  permalink: string;
  nsfw: boolean;
  /** Only invited people can see the community. Absent when Reddit did not say. */
  closed?: boolean;
}

/** Community types only invited people can read. "restricted" is not one: anyone reads it. */
const CLOSED_TYPES = new Set(["private", "employees_only", "gold_only"]);

/** Whether the post's community is one only invited people see; undefined when the thread does not say. */
export const communityClosed = (post: Pick<PostData, "subreddit_type">): boolean | undefined =>
  typeof post.subreddit_type === "string" ? CLOSED_TYPES.has(post.subreddit_type) : undefined;

/** Top-level comments kept for media in the post itself. */
export const POST_REPLY_LIMIT = 10;

/** Comments kept from above the one a reaction answered. */
export const ABOVE_LIMIT = 2;

const flairOf = (post: PostData) => post.link_flair_text?.replace(/\s+/g, " ").trim() || undefined;

/**
 * Picks the post or one comment out of a thread and returns its media and the
 * conversation around it: the post title, the comment it replied to (or the
 * post itself for a top-level comment) and the highest-scored replies.
 */
export function readThread(json: ThreadJson, commentId?: string, replyLimit = 5): ThreadTarget | undefined {
  const post = json[0]?.data.children[0]?.data;
  if (!post) return undefined;
  const nsfw = post.over_18 === true;
  const isClosed = communityClosed(post);
  const closed = isClosed === undefined ? {} : { closed: isClosed };

  if (!commentId) {
    const media = mediaRefs(post.media_metadata);
    if (media.length === 0 && post.url && post.post_hint === "image") {
      media.push({ id: post.id, kind: post.url.endsWith(".gif") ? "animated" : "image", url: post.url, alternatives: [], fromGiphy: false });
    }
    for (const item of post.gallery_data?.items ?? []) {
      const caption = item.caption?.replace(/\s+/g, " ").trim();
      const ref = caption ? media.find((m) => m.id === item.media_id) : undefined;
      if (ref && caption) ref.caption = caption;
    }
    // A post's media is talked about by the whole thread, and the names of
    // who or what it shows are often only in the comments: keep more of them.
    const context: CaptureContext = { postTitle: post.title, replies: topReplies({ id: post.id, replies: json[1] }, Math.max(replyLimit, POST_REPLY_LIMIT)) };
    const body = words(post.selftext);
    if (body) context.caption = body;
    const flair = flairOf(post);
    if (flair) context.flair = flair;
    if (post.score !== undefined) context.score = post.score;
    return { post, context, media, permalink: BASE + post.permalink, nsfw, ...closed };
  }

  const found = json[1] ? findComment(json[1], commentId) : undefined;
  if (!found) return undefined;
  const { comment, ancestors } = found;
  const [parent, ...further] = ancestors;
  const context: CaptureContext = { postTitle: post.title, replies: topReplies(comment, replyLimit) };
  // A parent that is only a picture has no words to keep.
  const parentText = parent ? words(parent.body) : post.title;
  if (parentText) context.parentText = parentText;
  const above = further.map((c) => words(c.body)).filter((w): w is string => Boolean(w)).slice(0, ABOVE_LIMIT);
  if (above.length) context.above = above;
  const postText = words(post.selftext);
  if (postText) context.postText = postText;
  const flair = flairOf(post);
  if (flair) context.flair = flair;
  if (comment.score !== undefined) context.score = comment.score;
  const caption = words(comment.body);
  if (caption) context.caption = caption;
  return {
    post,
    comment,
    context,
    media: mediaRefs(comment.media_metadata),
    permalink: BASE + (comment.permalink ?? `${post.permalink}${comment.id}/`),
    // Reddit marks posts, not comments: a reaction under a marked post is not itself marked.
    nsfw: false,
    ...closed,
  };
}

/** JSON URL for a post or comment permalink, with the comments above it (the answered one and ABOVE_LIMIT more). */
export function threadJsonUrl(permalink: string): string {
  const url = new URL(permalink);
  url.hostname = "www.reddit.com";
  url.pathname = `${url.pathname.replace(/\/$/, "")}.json`;
  url.search = `?raw_json=1&context=${1 + ABOVE_LIMIT}`;
  return url.toString();
}
