import type { CaptureContext } from "@gonnakeepthis/core";
import { gifId, imageParts } from "./dom";

/**
 * The public AppView's thread endpoint (no login, CORS-open). Only the
 * fields we read are typed; everything else is ignored. Shapes recorded in
 * fixtures/recorded/thread-*.json.
 */
export const APPVIEW = "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread";

export function threadUrl(actor: string, rkey: string): string {
  const uri = `at://${actor}/app.bsky.feed.post/${rkey}`;
  return `${APPVIEW}?uri=${encodeURIComponent(uri)}&depth=1&parentHeight=3`;
}

interface Label {
  val: string;
}
interface ImageView {
  thumb?: string;
  fullsize?: string;
  alt?: string;
}
interface EmbedView {
  $type?: string;
  images?: ImageView[];
  external?: { uri?: string; title?: string; description?: string };
  media?: EmbedView;
}
export interface PostView {
  uri: string;
  author: { did: string; handle: string };
  record: { text?: string };
  embed?: EmbedView;
  likeCount?: number;
  labels?: Label[];
}
export interface ThreadNode {
  $type?: string;
  post?: PostView;
  parent?: ThreadNode;
  replies?: ThreadNode[];
}
export interface ThreadResponse {
  thread: ThreadNode;
}

/** A file the post embeds, with the label the site shows for it. */
export interface EmbeddedMedia {
  url: string;
  /** Matches what the page shows: an image CID or a GIF id. */
  key: string;
  label?: string;
}

const ADULT = new Set(["porn", "sexual", "nudity", "graphic-media", "gore"]);
const GIF_HOSTS = new Set(["static.klipy.com", "k.gifs.bsky.app"]);

const text = (p: PostView | undefined) => p?.record.text?.replace(/\s+/g, " ").trim() || undefined;

/**
 * The files a post embeds, best original first. Images become the full-size
 * JPEG. GIFs from the built-in picker are served as real GIFs by Bluesky's
 * proxy at the record's path, so the original is a file that pastes anywhere.
 */
export function embeddedMedia(embed: EmbedView | undefined): EmbeddedMedia[] {
  if (!embed) return [];
  if (embed.media) return embeddedMedia(embed.media);
  const out: EmbeddedMedia[] = [];
  for (const image of embed.images ?? []) {
    const parts = imageParts(image.fullsize ?? image.thumb ?? "");
    if (!parts) continue;
    const label = image.alt?.trim();
    out.push({
      url: `https://cdn.bsky.app/img/feed_fullsize/plain/${parts.did}/${parts.cid}@jpeg`,
      key: parts.cid,
      ...(label ? { label } : {}),
    });
  }
  const external = embed.external;
  if (external?.uri) {
    try {
      const u = new URL(external.uri);
      const id = gifId(external.uri);
      if (GIF_HOSTS.has(u.hostname) && id && u.pathname.endsWith(".gif")) {
        const label = external.title?.trim();
        out.push({ url: `https://k.gifs.bsky.app${u.pathname}`, key: id, ...(label ? { label } : {}) });
      }
    } catch {
      // Not a URL: not media.
    }
  }
  return out;
}

export interface ThreadReading {
  post: PostView;
  media: EmbeddedMedia[];
  context: CaptureContext;
  nsfw: boolean;
}

/**
 * Context for the focused post: its own text is the caption; the thread's
 * root text stands in for a post title (the post itself when it is the
 * root); the direct parent is what it replied to; the most liked replies
 * are how people reacted.
 */
export function readThread(response: ThreadResponse): ThreadReading | undefined {
  const node = response.thread;
  const post = node.post;
  if (!post) return undefined;
  let root: PostView = post;
  for (let p = node.parent; p?.post; p = p.parent) root = p.post;

  const context: CaptureContext = { replies: [] };
  const title = text(root);
  if (title) context.postTitle = title;
  const own = text(post);
  if (own) context.caption = own;
  const parent = text(node.parent?.post);
  if (parent) context.parentText = parent;
  if (post.likeCount !== undefined) context.score = post.likeCount;
  context.replies = (node.replies ?? [])
    .flatMap((r) => (r.post ? [r.post] : []))
    .sort((a, b) => (b.likeCount ?? 0) - (a.likeCount ?? 0))
    .map(text)
    .filter((t): t is string => !!t)
    .slice(0, 5);

  const media = embeddedMedia(post.embed);
  const nsfw = (post.labels ?? []).some((l) => ADULT.has(l.val));
  return { post, media, context, nsfw };
}
