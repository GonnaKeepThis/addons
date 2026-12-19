import type { CaptureContext, CaptureSource } from "./capture";

/** A piece of media an adapter found in the page. */
export interface MediaCandidate {
  element: Element;
  /** Best-known URL for the media; may still be a resized preview. */
  url: string;
  /** A video, kept whole (the Keep button says so). Pictures and GIFs leave it out. */
  video?: boolean;
}

/** Everything needed to save a candidate. The file is downloaded by the background worker. */
export interface ResolvedCandidate {
  source: CaptureSource;
  context: CaptureContext;
  /**
   * Files to try, best first, before the original's address: for a video
   * that streams in pieces, the single files the page offers right now
   * (signed addresses that expire, so never stored).
   */
  files?: string[];
  /**
   * The file can only be read by the page itself: decrypted inside it
   * (WhatsApp, Telegram, a blob: address) or behind the site's login. The
   * page reads this address and hands the bytes over. (The source's
   * originalMediaUrl then names the file for good: a blob: address dies
   * with the tab.)
   */
  pageFile?: string;
}

/**
 * The reply box the user is typing in. The quick picker anchors itself to
 * `anchor` and puts focus back on `element` when it closes.
 */
export interface Composer {
  /** The focused editable element (textarea, input or contenteditable). */
  element: Element;
  /** The box to position the picker against: the whole composer if known, else `element`. */
  anchor: Element;
  /**
   * Whether `insertIntoComposer` can put a file into this composer. When
   * false the picker copies to the clipboard instead and the user pastes.
   */
  insertable: boolean;
  /**
   * The file types the box takes, when it takes only some (a subreddit that
   * allows pictures but no GIFs). Absent: any picture.
   */
  accepts?: string[];
  /**
   * How many files one message here can carry, when more than one (a chat
   * app's attachments); `stillsOnly` where moving ones go alone (X: up to
   * four pictures or one GIF). Absent: one picture per reply.
   */
  several?: { max: number; stillsOnly?: boolean };
  /**
   * The text this reply answers (the parent comment, or the post title), if
   * the adapter can tell. Stored with the use, so the library learns when
   * the user reaches for each reaction.
   */
  replyTo?: string;
}

export type InsertResult =
  /** confirmed: the draft visibly shows the file; false when the site took it without a sign we can read. */
  | { status: "inserted"; confirmed?: boolean }
  | { status: "unsupported"; reason: string };

/**
 * Everything site-specific lives behind this interface. The core never
 * imports an adapter; the extension shell wires them together.
 *
 * Adapters run in the page (content script). They resolve a candidate to the
 * original file URL plus context; downloading happens in the background
 * worker, which is not bound by the page's CORS rules.
 */
export interface SiteAdapter {
  /** Stable identifier stored on every capture, e.g. "reddit". */
  readonly site: string;
  /** What its reply box does with a pasted file (see SendHabits). */
  readonly sends?: SendHabits;
  /** Match patterns for the pages this adapter handles. */
  readonly matches: readonly string[];
  findMedia(root: ParentNode): MediaCandidate[];
  /** The element as a candidate, for hover detection; undefined if it is not saveable media. */
  candidateFor(element: Element): MediaCandidate | undefined;
  /** io.fetch: the fetch for the site's own reads (the add-on paces Reddit's); the page's fetch when absent. */
  resolve(candidate: MediaCandidate, io?: { fetch?: typeof fetch }): Promise<ResolvedCandidate>;
  /**
   * Cheap guesses at the original's address, from the page alone (no
   * network): the Keep button asks whether any of them is kept already.
   * Optional; the candidate's own URL is always asked about.
   */
  originalGuesses?(candidate: MediaCandidate): string[];
  /**
   * The composer that has focus, if any. Optional: without it the picker
   * falls back to the focused editable element, or the middle of the page.
   */
  findComposer?(doc: Document): Composer | undefined;
  /**
   * Put a file into the reply box the user is typing in, if the site allows
   * it. Only called for a composer with `insertable: true`.
   */
  insertIntoComposer(file: Blob, composer?: Composer): Promise<InsertResult>;
}

/**
 * What the quick picker needs from a site: where the reply box is, what it
 * answers, and how to put a picture into it. Every SiteAdapter is one; sites
 * where the user only replies (Discord, Slack, WhatsApp Web, X, GitHub) have
 * just this part (packages/adapter-chat).
 */
/**
 * What a site does with a file pasted into its reply box, as measured live
 * (tools/live/send.ts). The picker reads it to say, before the pick, when a
 * picture can't go in whole, and to send the next best thing instead.
 */
export interface SendHabits {
  /** The site's name as people say it, for "WhatsApp turns pasted GIFs still". */
  name: string;
  /** "still": the site sends a pasted GIF as a still picture, so it goes as a short video instead. */
  gif?: "whole" | "still";
  /** The biggest file the box takes, in bytes; past it the picture's link goes instead. */
  maxBytes?: number;
}

export interface ComposerSite {
  readonly site: string;
  readonly sends?: SendHabits;
  findComposer?(doc: Document): Composer | undefined;
  insertIntoComposer(file: Blob, composer?: Composer): Promise<InsertResult>;
}

/**
 * The picture or video an element stands over: itself, the video it is in,
 * or the one piece of media in the nearest small box around it. Sites lay
 * links and covers over their media, and the pointer lands on those.
 * `accept` says which media count; `stop` bounds the walk (a post, a message).
 */
export function mediaNear(el: Element, accept: (media: Element) => boolean, stop = "body", levels = 5): Element | undefined {
  if (el.tagName === "IMG" || el.tagName === "VIDEO") return el;
  const video = el.closest("video");
  if (video) return video;
  let box: Element | null = el;
  for (let level = 0; box && level < levels; level++, box = box.parentElement) {
    if (box.matches(stop)) return undefined;
    const inside = [...box.querySelectorAll("img, video")].filter(accept);
    if (inside.length === 1) return inside[0];
    if (inside.length > 1) return undefined;
  }
  return undefined;
}
