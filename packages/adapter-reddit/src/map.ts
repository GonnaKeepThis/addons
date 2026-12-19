import type { MediaCandidate } from "@gonnakeepthis/core";
import { findMedia, ownerOf } from "./dom";

/**
 * The reactions in a thread, read from what the page holds right now. Nothing
 * here asks Reddit for anything: every loaded comment says what it carries
 * (`content-type`: text, image, giphy, video) and who it answers
 * (`parentid`), so a map of the loaded part costs no request. A thread page
 * loads only part of its comments (about a quarter of a 450-comment thread,
 * seen live 2026-12-09), so a map is always "so far".
 */

export type ReactionKind = "gif" | "picture" | "video";

export interface ThreadReaction {
  /** The comment's id (t1_…), or the post's for the post's own picture. */
  id: string;
  /** The comment or post that holds it; scroll here to show it. */
  owner: Element;
  media: MediaCandidate;
  kind: ReactionKind;
  /** 0 for a reply to the post. */
  depth: number;
  author?: string;
  score?: number;
  /** What it answered: the parent comment's words, or the post's title. */
  setup?: string;
  /** Who said the setup; absent when it answers the post. */
  setupAuthor?: string;
}

export interface ThreadMap {
  /** In page order, which is the thread's order. */
  reactions: ThreadReaction[];
  /** Comments in the page now. */
  loaded: number;
  /** Comments the post says it has. */
  total?: number;
  /** Branches behind a "more replies" or "View more comments" control. */
  closed: number;
}

const COMMENT = "shreddit-comment";
/** The controls that load more of the thread in place, each with one request when pressed. */
const CLOSED = 'faceplate-partial[src*="/more-comments/"]';

const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() || undefined;
const ownWords = (comment: Element) => {
  const id = comment.getAttribute("thingid");
  return id ? words(comment.querySelector(`[id="${id}-comment-rtjson-content"]`)) : undefined;
};
const numberOf = (raw: string | null) => {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? n : undefined;
};
const person = (raw: string | null) => (raw && raw !== "[deleted]" ? raw : undefined);

function kindOf(owner: Element, media: MediaCandidate): ReactionKind {
  if (media.video) return "video";
  const said = owner.getAttribute("content-type");
  if (said === "giphy") return "gif";
  if (said === "video") return "video";
  try {
    if (/\.gif$/i.test(new URL(media.url).pathname) || /format=mp4/.test(media.url)) return "gif";
  } catch {
    // An address that does not parse is not a GIF's.
  }
  return media.element.tagName === "IMG" ? "picture" : "gif";
}

/** Is this page a thread: one post with its comments? */
export const isThread = (doc: Document) => doc.querySelectorAll("shreddit-post").length === 1 && /\/comments\//.test(doc.location?.pathname ?? "");

export function mapThread(doc: Document): ThreadMap {
  const comments = [...doc.querySelectorAll(COMMENT)];
  const post = doc.querySelector("shreddit-post");
  const title = post?.getAttribute("post-title") ?? undefined;
  const byId = new Map<string, Element>();
  for (const c of comments) {
    const id = c.getAttribute("thingid");
    if (id) byId.set(id, c);
  }
  const reactions: ThreadReaction[] = [];
  for (const comment of comments) {
    // Text comments are the bulk of a thread; the page says so, and they are skipped unread.
    if (comment.getAttribute("content-type") === "text") continue;
    const id = comment.getAttribute("thingid");
    if (!id) continue;
    // Replies nest inside their parent, so only media this comment itself owns counts.
    const own = findMedia(comment).filter((m) => ownerOf(m.element) === comment);
    const parent = byId.get(comment.getAttribute("parentid") ?? "");
    const setup = parent ? (ownWords(parent) ?? (parent.getAttribute("content-type") !== "text" ? "(a picture)" : undefined)) : title;
    for (const media of own) {
      const reaction: ThreadReaction = { id, owner: comment, media, kind: kindOf(comment, media), depth: numberOf(comment.getAttribute("depth")) ?? 0 };
      const author = person(comment.getAttribute("author"));
      if (author) reaction.author = author;
      const score = numberOf(comment.getAttribute("score"));
      if (score !== undefined) reaction.score = score;
      if (setup) reaction.setup = setup;
      const setupAuthor = parent ? person(parent.getAttribute("author")) : undefined;
      if (setupAuthor) reaction.setupAuthor = setupAuthor;
      reactions.push(reaction);
    }
  }
  const map: ThreadMap = { reactions, loaded: comments.length, closed: doc.querySelectorAll(CLOSED).length };
  const total = numberOf(post?.getAttribute("comment-count") ?? null);
  if (total !== undefined) map.total = total;
  return map;
}
