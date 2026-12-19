import type { CaptureContext } from "@gonnakeepthis/core";
import { type CommentData, communityClosed, mediaRefs, type PostData, words } from "./thread";
import { videoFromPost } from "./video";

/**
 * A person's saved posts and comments (`/user/<name>/saved.json`), read with
 * their own Reddit sign-in. Reddit hands the list out 100 at a time, newest
 * first, and stops after about 1,000. Checked live on 2026-12-08 (signed in,
 * www and old.reddit both answer JSON); the shapes below are the listing
 * shapes Reddit uses everywhere (t3 posts, t1 comments).
 */

const BASE = "https://www.reddit.com";

/** Reddit's own media hosts, which the extension may read without asking (host_permissions). */
const REDDIT_MEDIA = /^(i|v|preview|external-preview)\.redd\.it$/i;

export const SAVED_PAGE_SIZE = 100;

/** Who is signed in. */
export const ME_URL = `${BASE}/api/me.json?raw_json=1`;

/** The name of the signed-in account, from /api/me.json; undefined when signed out. */
export function usernameFrom(json: unknown): string | undefined {
  const data = (json as { data?: { name?: unknown } } | undefined)?.data ?? (json as { name?: unknown } | undefined);
  const name = data?.name;
  return typeof name === "string" && /^[\w-]{1,32}$/.test(name) ? name : undefined;
}

/** One page of the saved list. */
export function savedUrl(user: string, after?: string, limit = SAVED_PAGE_SIZE): string {
  const url = new URL(`${BASE}/user/${encodeURIComponent(user)}/saved.json`);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("raw_json", "1");
  if (after) url.searchParams.set("after", after);
  return url.toString();
}

export interface SavedMedia {
  /** Best file first; `alternatives` are tried in order when it fails. */
  url: string;
  alternatives: string[];
  kind: "image" | "animated" | "video";
  /** A gallery picture's own caption. */
  caption?: string;
}

export interface SavedItem {
  kind: "post" | "comment";
  /** Reddit's full name ("t3_abc"), stable across pages. */
  name: string;
  permalink: string;
  subreddit?: string;
  author?: string;
  nsfw: boolean;
  /** Only invited people can see its community. Absent when Reddit did not say. */
  closed?: boolean;
  context: CaptureContext;
  media: SavedMedia[];
  /**
   * Why there is nothing to bring: "text" (a text post or a comment with no
   * picture), "gone" (deleted or removed), "elsewhere" (a link to another
   * site Reddit keeps no copy of).
   */
  empty?: "text" | "gone" | "elsewhere";
  /** For "elsewhere": the link. */
  link?: string;
}

export interface SavedPage {
  items: SavedItem[];
  /** The cursor for the next page; absent on the last one. */
  after?: string;
}

interface PreviewImage {
  source?: { url?: string };
  variants?: { gif?: { source?: { url?: string } }; mp4?: { source?: { url?: string } } };
}

interface SavedPost extends PostData {
  name?: string;
  is_video?: boolean;
  is_self?: boolean;
  removed_by_category?: string | null;
  url_overridden_by_dest?: string;
  preview?: { images?: PreviewImage[]; reddit_video_preview?: unknown };
  secure_media?: unknown;
  media?: unknown;
  crosspost_parent_list?: SavedPost[];
}

interface SavedComment extends CommentData {
  name?: string;
  subreddit?: string;
  link_title?: string;
  link_permalink?: string;
  over_18?: boolean;
  subreddit_type?: string;
}

const host = (url: string | undefined) => {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return "";
  }
};
const onReddit = (url: string | undefined) => REDDIT_MEDIA.test(host(url));
const absolute = (permalink: string | undefined) => (permalink ? new URL(permalink, BASE).toString() : undefined);
const IMAGE_FILE = /\.(jpe?g|png|webp|gif)$/i;

/** The pictures, GIFs and videos of a saved post, with Reddit's own copies preferred. */
function postMedia(post: SavedPost): { media: SavedMedia[]; elsewhere?: string } {
  // A crosspost carries its media on the original.
  const own = post.crosspost_parent_list?.[0] && !post.media_metadata && !post.is_video && !onReddit(post.url) ? post.crosspost_parent_list[0] : post;

  if (own.media_metadata) {
    const refs = mediaRefs(own.media_metadata);
    const captions = new Map((own.gallery_data?.items ?? []).map((i) => [i.media_id, i.caption?.replace(/\s+/g, " ").trim()]));
    // A gallery's order is gallery_data's, not the metadata's.
    const order = (own.gallery_data?.items ?? []).map((i) => i.media_id);
    refs.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9));
    const media = refs
      // Giphy files live on Giphy, which needs its own permission.
      .filter((r) => !r.fromGiphy)
      .map((r) => {
        const caption = captions.get(r.id);
        return { url: r.url, alternatives: r.alternatives, kind: r.kind, ...(caption ? { caption } : {}) } satisfies SavedMedia;
      });
    if (media.length) return { media };
  }

  const video = () => {
    const v = videoFromPost(own as never);
    if (!v?.files.length) return undefined;
    const [url, ...alternatives] = v.files;
    return { media: [{ url: url!, alternatives, kind: "video" as const }] };
  };
  if (own.is_video) {
    const found = video();
    if (found) return found;
  }

  const url = own.url_overridden_by_dest ?? own.url;
  if (url && onReddit(url) && IMAGE_FILE.test(new URL(url).pathname)) {
    return { media: [{ url, alternatives: [], kind: /\.gif$/i.test(url) ? "animated" : "image" }] };
  }

  // A link to Imgur, Giphy and the like: Reddit keeps a copy of what it
  // showed (external-preview.redd.it), the GIF itself for animations.
  const preview = own.preview?.images?.[0];
  const gif = preview?.variants?.gif?.source?.url;
  const mp4 = preview?.variants?.mp4?.source?.url;
  const still = preview?.source?.url;
  if (!own.is_self && (gif || mp4) && [gif, mp4].some(onReddit)) {
    const files = [gif, mp4].filter((u): u is string => !!u && onReddit(u));
    return { media: [{ url: files[0]!, alternatives: files.slice(1), kind: "animated" }] };
  }
  const previewVideo = own.is_self ? undefined : video();
  if (previewVideo) return previewVideo;
  if (!own.is_self && still && onReddit(still) && own.post_hint === "image") {
    return { media: [{ url: still, alternatives: [], kind: "image" }] };
  }
  if (!own.is_self && url && !/reddit\.com$/i.test(host(url))) return { media: [], elsewhere: url };
  return { media: [] };
}

/** Pictures in a comment: its media_metadata, else a bare Reddit image link in its text. */
function commentMedia(comment: SavedComment): SavedMedia[] {
  const refs = mediaRefs(comment.media_metadata).filter((r) => !r.fromGiphy);
  if (refs.length) return refs.map((r) => ({ url: r.url, alternatives: r.alternatives, kind: r.kind }));
  const links = [...(comment.body ?? "").matchAll(/https:\/\/(?:i|preview)\.redd\.it\/[^\s)\]]+/g)].map((m) => m[0]);
  return [...new Set(links)].map((url) => ({ url, alternatives: [], kind: /\.gif(\?|$)/i.test(url) ? "animated" : "image" }));
}

const closedOf = (thing: { subreddit_type?: string }) => {
  const closed = communityClosed(thing);
  return closed === undefined ? {} : { closed };
};

function readPost(post: SavedPost): SavedItem {
  const context: CaptureContext = { postTitle: post.title, replies: [] };
  const body = words(post.selftext);
  if (body) context.caption = body;
  if (typeof post.score === "number") context.score = post.score;
  const base = {
    kind: "post" as const,
    name: post.name ?? `t3_${post.id}`,
    permalink: absolute(post.permalink) ?? BASE,
    ...(post.subreddit ? { subreddit: post.subreddit } : {}),
    ...(post.author && post.author !== "[deleted]" ? { author: post.author } : {}),
    nsfw: post.over_18 === true,
    ...closedOf(post),
    context,
  };
  if (post.removed_by_category) return { ...base, media: [], empty: "gone" };
  const { media, elsewhere } = postMedia(post);
  if (media.length) return { ...base, media };
  if (elsewhere) return { ...base, media, empty: "elsewhere", link: elsewhere };
  return { ...base, media, empty: "text" };
}

function readComment(comment: SavedComment): SavedItem {
  const context: CaptureContext = { replies: [] };
  if (comment.link_title) context.postTitle = comment.link_title;
  const caption = words(comment.body);
  if (caption) context.caption = caption;
  if (typeof comment.score === "number") context.score = comment.score;
  const media = commentMedia(comment);
  const gone = comment.body === "[deleted]" || comment.body === "[removed]";
  return {
    kind: "comment",
    name: comment.name ?? `t1_${comment.id}`,
    permalink: absolute(comment.permalink) ?? absolute(comment.link_permalink) ?? BASE,
    ...(comment.subreddit ? { subreddit: comment.subreddit } : {}),
    ...(comment.author && comment.author !== "[deleted]" ? { author: comment.author } : {}),
    // over_18 on a comment is its post's mark, not the comment's own (see readThread).
    nsfw: false,
    ...closedOf(comment),
    context,
    media,
    ...(media.length ? {} : { empty: gone ? ("gone" as const) : ("text" as const) }),
  };
}

/** One page of /user/<name>/saved.json. Unknown kinds are left out. */
export function readSavedPage(json: unknown): SavedPage {
  const data = (json as { data?: { children?: Array<{ kind?: string; data?: unknown }>; after?: string | null } } | undefined)?.data;
  const items: SavedItem[] = [];
  for (const child of data?.children ?? []) {
    if (!child?.data) continue;
    if (child.kind === "t3") items.push(readPost(child.data as SavedPost));
    else if (child.kind === "t1") items.push(readComment(child.data as SavedComment));
  }
  return { items, ...(data?.after ? { after: data.after } : {}) };
}

/**
 * Permalinks from Reddit's data request (saved_posts.csv, saved_comments.csv:
 * "id,permalink" rows). Only links: each is read on its own afterwards.
 */
export function permalinksFromCsv(csv: string): string[] {
  const out: string[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const m = /https?:\/\/(?:www\.|old\.)?reddit\.com\/r\/[^\s",]+/i.exec(line);
    if (m) out.push(m[0].replace(/^http:/, "https:"));
  }
  return [...new Set(out)];
}

/** Reddit's full name ("t3_abc", "t1_def") of the post or comment a permalink points at. */
export function nameFromPermalink(permalink: string): string | undefined {
  let path: string;
  try {
    path = new URL(permalink).pathname;
  } catch {
    return undefined;
  }
  const m = /\/comments\/([a-z0-9]+)(?:\/[^/]*\/([a-z0-9]+))?/i.exec(path);
  if (!m) return undefined;
  return m[2] ? `t1_${m[2].toLowerCase()}` : `t3_${m[1]!.toLowerCase()}`;
}

/**
 * The saved item a thread's JSON (`threadJsonUrl(permalink)`) holds: the post,
 * or the comment the permalink points at, read the way the saved list is.
 * For links from Reddit's data request, which name items but carry nothing else.
 */
export function itemFromThread(json: unknown, permalink: string): SavedItem | undefined {
  const parts = json as Array<{ data?: { children?: Array<{ kind?: string; data?: Record<string, unknown> }> } }> | undefined;
  const post = parts?.[0]?.data?.children?.[0]?.data;
  if (!Array.isArray(parts) || !post) return undefined;
  const name = nameFromPermalink(permalink);
  const listing = (child: unknown) => ({ data: { children: [child] } });
  if (name?.startsWith("t1_")) {
    const id = name.slice(3);
    const find = (children: unknown): Record<string, unknown> | undefined => {
      for (const c of (children as Array<{ kind?: string; data?: Record<string, unknown> }> | undefined) ?? []) {
        if (c?.kind !== "t1" || !c.data) continue;
        if (c.data.id === id) return c.data;
        const replies = c.data.replies as { data?: { children?: unknown } } | undefined;
        const found = typeof replies === "object" && replies ? find(replies.data?.children) : undefined;
        if (found) return found;
      }
      return undefined;
    };
    const comment = find(parts[1]?.data?.children);
    if (!comment) return undefined;
    return readSavedPage(listing({ kind: "t1", data: { ...comment, link_title: post.title, subreddit: comment.subreddit ?? post.subreddit, over_18: post.over_18, subreddit_type: comment.subreddit_type ?? post.subreddit_type } })).items[0];
  }
  return readSavedPage(listing({ kind: "t3", data: post })).items[0];
}
