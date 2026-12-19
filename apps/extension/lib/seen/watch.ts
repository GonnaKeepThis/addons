import { contextFromDom, isThread, locate, mapThread, originalFromDom, parsePermalink, type ThreadReaction } from "@gonnakeepthis/adapter-reddit";
import { previewOf } from "../thread-map";
import type { Sighting, ThreadSighting } from "./pool";
import { parseSeen, SEEN_KEY, SEEN_MESSAGE, type SeenRequest } from "./store";

/**
 * Fills Seen lately from a Reddit thread as someone reads it: which reactions
 * were on their screen, and what they did around each one (played it, opened
 * it, voted, replied, opened branches, stayed). It reads only what the page
 * already holds and what the person does; it asks Reddit for nothing.
 *
 * Off until the switch is on (lib/seen/store.ts), and never in a private
 * window. Reports go to the worker every few seconds and when the tab is left.
 */

interface Api {
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>> };
    onChanged: {
      addListener(fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
      removeListener(fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
    };
  };
  runtime: { sendMessage(message: unknown): Promise<unknown> };
  extension?: { inIncognitoContext?: boolean };
}

/** How much of a reaction must show before it counts as on screen. */
const SHOWING = 0.6;
const REPORT_EVERY_MS = 8000;
/** A play this soon after a press on the player was the person's; any other started by itself. */
const PRESS_TO_PLAY_MS = 1500;
/** A comment that appears this soon after a press in a reply box is the person's own. */
const REPLY_LANDS_MS = 10_000;

interface Tracked {
  reaction: ThreadReaction;
  /** When it came on screen, while it is. */
  since?: number;
  ms: number;
  plays: number;
  opened: number;
  auto?: true;
  upvoted?: boolean;
  downvoted?: boolean;
  replied?: true;
  pressedAt?: number;
  video?: HTMLVideoElement;
  /** Something to report since the last one. */
  dirty: boolean;
  /** Reported at least once, so later reports may be changes only. */
  told: boolean;
}

const path = (e: Event): Element[] => (e.composedPath?.() ?? []).filter((n): n is Element => (n as Element).nodeType === 1);

/** The vote a press landed on, read from Reddit's own buttons. */
export function voteIn(elements: readonly Element[]): "up" | "down" | undefined {
  for (const el of elements) {
    if (el.tagName !== "BUTTON") continue;
    if (el.hasAttribute("upvote")) return "up";
    if (el.hasAttribute("downvote")) return "down";
    const label = (el.getAttribute("aria-label") ?? "").toLowerCase();
    if (label === "upvote") return "up";
    if (label === "downvote") return "down";
  }
  return undefined;
}

/** A press inside a box for writing a comment, on one of its buttons. */
export const inComposer = (elements: readonly Element[]) =>
  elements.some((el) => el.tagName === "BUTTON") && elements.some((el) => /COMPOSER/.test(el.tagName) || el.matches?.("form[action*='comment']"));

/** A press that opens more of the thread: "more replies", or unfolding a comment. */
export const opensBranch = (elements: readonly Element[]) =>
  elements.some((el) => el.matches?.('faceplate-partial[src*="/more-comments/"]') || (el.tagName === "SUMMARY" && !!el.closest?.("shreddit-comment")) || (el.tagName === "BUTTON" && el.getAttribute("aria-controls")?.includes("comment-children")));

export function mountSeenWatch(api: Api, doc: Document = document): () => void {
  const win = doc.defaultView!;
  // A private window is never recorded.
  if (api.extension?.inIncognitoContext) return () => undefined;
  let on = false;
  const tracked = new Map<string, Tracked>();
  const byElement = new WeakMap<Element, Tracked>();
  let knownComments = new Set<string>();
  let observer: MutationObserver | undefined;
  let showing: IntersectionObserver | undefined;
  let rescanTimer: ReturnType<typeof setTimeout> | undefined;
  let reportTimer: ReturnType<typeof setInterval> | undefined;
  let composerAt = 0;
  let thread: { key: string; since?: number; ms: number; opened: number; replied?: true; dirty: boolean } | undefined;
  let page = "";

  const visible = () => doc.visibilityState === "visible";
  const idOf = (r: ThreadReaction) => `${r.id}|${r.media.url}`;

  const settleTime = (now: number) => {
    for (const t of tracked.values()) {
      if (t.since === undefined) continue;
      if (now > t.since) {
        t.ms += now - t.since;
        t.dirty = true;
      }
      t.since = visible() ? now : undefined;
    }
    if (thread?.since !== undefined) {
      if (now > thread.since) {
        thread.ms += now - thread.since;
        thread.dirty = true;
      }
      thread.since = visible() ? now : undefined;
    }
  };

  const onPlay = (t: Tracked) => () => {
    if (t.pressedAt !== undefined && Date.now() - t.pressedAt < PRESS_TO_PLAY_MS) t.plays += 1;
    else t.auto = true;
    t.pressedAt = undefined;
    t.dirty = true;
  };

  /** A player's own video, once the page has made it; its plays are then heard directly. */
  const hear = (t: Tracked) => {
    if (t.video?.isConnected) return;
    const el = t.reaction.media.element;
    const video = el.tagName === "VIDEO" ? (el as HTMLVideoElement) : (el.shadowRoot?.querySelector("video") ?? el.querySelector("video"));
    if (!video) return;
    t.video = video;
    video.addEventListener("play", onPlay(t));
    // Already going when first seen: nobody pressed for it.
    if (!video.paused && t.plays === 0) {
      t.auto = true;
      t.dirty = true;
    }
  };

  const scan = () => {
    if (!on) return;
    if (!isThread(doc)) return;
    if (doc.location.pathname !== page) {
      // Reddit swaps pages without a reload: what was tracked belongs to the page before.
      void report();
      tracked.clear();
      page = doc.location.pathname;
      knownComments = new Set();
      const post = parsePermalink(doc.location.href)?.postId;
      thread = post ? { key: `reddit:${post}`, ms: 0, opened: 0, dirty: false, ...(visible() ? { since: Date.now() } : {}) } : undefined;
    }
    const map = mapThread(doc);
    // A comment that lands right after a press in a reply box is the person's own answer.
    const now = Date.now();
    const comments = [...doc.querySelectorAll("shreddit-comment")];
    const landed = knownComments.size > 0 && now - composerAt < REPLY_LANDS_MS ? comments.filter((c) => !knownComments.has(c.getAttribute("thingid") ?? "")) : [];
    knownComments = new Set(comments.map((c) => c.getAttribute("thingid") ?? ""));
    if (landed.length === 1) {
      composerAt = 0;
      const parent = landed[0]!.getAttribute("parentid");
      if (thread) {
        thread.replied = true;
        thread.dirty = true;
      }
      for (const t of tracked.values())
        if (t.reaction.id === parent) {
          t.replied = true;
          t.dirty = true;
        }
    }
    for (const r of map.reactions) {
      const id = idOf(r);
      let t = tracked.get(id);
      if (!t) {
        t = { reaction: r, ms: 0, plays: 0, opened: 0, dirty: false, told: false };
        tracked.set(id, t);
      } else if (t.reaction.media.element !== r.media.element) {
        // The page drew it again: follow the new element.
        showing?.unobserve(t.reaction.media.element);
        t.reaction = r;
        t.video = undefined;
      }
      byElement.set(r.media.element, t);
      showing?.observe(r.media.element);
      hear(t);
    }
  };
  const rescan = () => {
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(scan, 500);
  };

  const sightingOf = (t: Tracked): Sighting | undefined => {
    const r = t.reaction;
    const where = locate(r.media.element, doc.location.href);
    if (!where?.postId) return undefined;
    const dom = contextFromDom(r.media.element, 3);
    const community = /\/r\/([^/]+)/.exec(where.permalink)?.[1];
    const post = doc.querySelector("shreddit-post");
    const { still, clip } = previewOf(r);
    const https = (u: string | undefined) => (u && /^https:/.test(u) ? u : undefined);
    return {
      key: r.media.url,
      source: {
        site: "reddit",
        permalink: where.permalink,
        originalMediaUrl: originalFromDom(r.media),
        // The post's mark is the post's: a picture in a comment under it is not marked (adapter-reddit readThread).
        nsfw: where.commentId ? false : (post?.hasAttribute("nsfw") ?? false),
        ...(community ? { community } : {}),
        ...(dom.author ? { author: dom.author } : {}),
      },
      context: dom.context,
      seenUrl: r.media.url,
      kind: r.kind,
      ...(https(still) ? { still: https(still)! } : {}),
      ...(https(clip) ? { clip: https(clip)! } : {}),
      thread: `reddit:${where.postId}`,
      onScreenMs: Math.round(t.ms),
      plays: t.plays,
      opened: t.opened,
      ...(t.auto ? { auto: true } : {}),
      ...(t.upvoted !== undefined ? { upvoted: t.upvoted } : {}),
      ...(t.downvoted !== undefined ? { downvoted: t.downvoted } : {}),
      ...(t.replied ? { replied: true } : {}),
    };
  };

  const report = async () => {
    settleTime(Date.now());
    const sightings: Sighting[] = [];
    for (const t of tracked.values()) {
      if (!t.dirty) continue;
      // Not yet a meeting (lib/seen/pool.ts decides for good; this spares the message).
      if (!t.told && t.ms < 1000 && !t.plays && !t.opened && !t.upvoted && !t.replied) continue;
      let sighting: Sighting | undefined;
      try {
        sighting = sightingOf(t);
      } catch {
        sighting = undefined;
      }
      t.dirty = false;
      if (!sighting) continue;
      sightings.push(sighting);
      t.told = true;
      // Counts are sent as "since the last report".
      t.ms = 0;
      t.plays = 0;
      t.opened = 0;
      t.upvoted = undefined;
      t.downvoted = undefined;
    }
    const threads: ThreadSighting[] = [];
    if (thread?.dirty) {
      threads.push({ thread: thread.key, ms: Math.round(thread.ms), opened: thread.opened, ...(thread.replied ? { replied: true } : {}) });
      thread.ms = 0;
      thread.opened = 0;
      thread.dirty = false;
    }
    if (!sightings.length && !threads.length) return;
    const request: SeenRequest = { type: SEEN_MESSAGE, op: "observe", sightings: sightings.slice(0, 200), threads };
    await api.runtime.sendMessage(request).catch(() => undefined);
  };

  const onClick = (e: Event) => {
    const elements = path(e);
    const now = Date.now();
    const comment = elements.find((el) => el.tagName === "SHREDDIT-COMMENT");
    const vote = voteIn(elements);
    if (vote && comment) {
      const id = comment.getAttribute("thingid");
      for (const t of tracked.values()) {
        if (t.reaction.id !== id) continue;
        // Pressing a vote again takes it back; the page's own state is read a moment later.
        const button = elements.find((el) => el.tagName === "BUTTON")!;
        win.setTimeout(() => {
          const pressed = button.getAttribute("aria-pressed") !== "false";
          if (vote === "up") t.upvoted = pressed;
          else t.downvoted = pressed;
          t.dirty = true;
        }, 300);
      }
      return;
    }
    if (inComposer(elements)) composerAt = now;
    if (opensBranch(elements) && thread) {
      thread.opened += 1;
      thread.dirty = true;
    }
    for (const el of elements) {
      const t = byElement.get(el);
      if (!t) continue;
      if (t.reaction.kind === "picture") {
        t.opened += 1;
        t.dirty = true;
      } else {
        hear(t);
        if (!t.video) {
          // No video to listen to (a closed player): the press itself is the play.
          t.plays += 1;
          t.dirty = true;
        } else if (t.video.paused) {
          // It waits for a press: the play that follows is theirs.
          t.pressedAt = now;
        } else {
          // Already going (Reddit plays comment GIFs by itself and loops them by
          // hand, so "play" fires at every round): a press on it opens it big.
          t.opened += 1;
          t.dirty = true;
        }
      }
      break;
    }
  };

  const onVisibility = () => {
    settleTime(Date.now());
    if (!visible()) void report();
  };
  const onHide = () => void report();

  const start = () => {
    if (observer) return;
    showing = new win.IntersectionObserver(
      (entries) => {
        const now = Date.now();
        for (const entry of entries) {
          const t = byElement.get(entry.target);
          if (!t) continue;
          const is = entry.isIntersecting && entry.intersectionRatio >= SHOWING;
          if (is && t.since === undefined && visible()) t.since = now;
          else if (!is && t.since !== undefined) {
            t.ms += Math.max(0, now - t.since);
            t.since = undefined;
            t.dirty = true;
          }
        }
      },
      { threshold: [0, SHOWING, 1] },
    );
    observer = new MutationObserver(rescan);
    observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true });
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("visibilitychange", onVisibility);
    win.addEventListener("pagehide", onHide);
    reportTimer = setInterval(() => void report(), REPORT_EVERY_MS);
    scan();
  };
  const stop = () => {
    observer?.disconnect();
    observer = undefined;
    showing?.disconnect();
    showing = undefined;
    clearTimeout(rescanTimer);
    clearInterval(reportTimer);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pagehide", onHide);
    tracked.clear();
    thread = undefined;
    page = "";
  };

  const apply = (raw: unknown) => {
    const next = parseSeen(raw).on;
    if (next === on) return;
    on = next;
    if (on) start();
    else stop();
  };
  const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === "local" && SEEN_KEY in changes) apply(changes[SEEN_KEY]!.newValue);
  };
  api.storage.onChanged.addListener(onChanged);
  void api.storage.local
    .get(SEEN_KEY)
    .then((items) => apply(items[SEEN_KEY]))
    .catch(() => undefined);

  return () => {
    api.storage.onChanged.removeListener(onChanged);
    if (on) void report();
    stop();
  };
}
