import { CaptureContext, CaptureSource } from "@gonnakeepthis/core";
import { z } from "zod";

/**
 * Seen lately: the reactions someone scrolled past on pages and did not keep,
 * held for a second chance. A small pool on this device only (never synced,
 * outside the library's stored shape), ordered by how they behaved around
 * each one. Everything here is pure; lib/seen/store.ts keeps it and
 * lib/seen/watch.ts fills it from a page.
 *
 * The rules: a cap, and a better older candidate is never
 * pushed out by a worse newer one; many signals are recorded, few are used
 * until there are enough keeps to fit weights against (see WEIGHTS).
 */

/** At most this many, and none older than MAX_AGE_MS. */
export const CAP = 300;
export const MAX_AGE_MS = 30 * 24 * 3600e3;
/** The newest fifth is not judged yet: a newcomer has had no time to collect signals. */
export const FRESH_SHARE = 0.2;
/** One long thread must not fill the pool. */
export const PER_THREAD = 12;
/** On screen for less than this is a scroll past, not a meeting. */
export const MIN_ON_SCREEN_MS = 1000;
/** A thread someone stayed in this long counts as one they cared about. */
export const LINGER_MS = 60_000;
export const OUTCOMES_KEPT = 1000;

const count = z.number().int().min(0).max(1_000_000);
const ms = z.number().min(0).max(MAX_AGE_MS);

/** What was seen of the person's behaviour around one reaction. Recorded whole; the score reads part of it. */
export const SeenSignals = z.object({
  /** Milliseconds it stayed on screen, over every visit. */
  onScreenMs: ms.default(0),
  /** Times the person started it playing (a press on a GIF or video that waits for one). */
  plays: count.default(0),
  /** It played by itself: this page does not wait for a press, so "not played" says nothing. */
  auto: z.boolean().optional(),
  /** Times a picture was opened big. */
  opened: count.default(0),
  upvoted: z.boolean().optional(),
  downvoted: z.boolean().optional(),
  /** The person answered its comment. */
  replied: z.boolean().optional(),
  /** Times it was offered in Seen lately and passed over. */
  passes: count.default(0),
  /** How close it is to what the person keeps, 0 to 1, when a model on this device could tell. */
  like: z.number().min(0).max(1).optional(),
});
export type SeenSignals = z.infer<typeof SeenSignals>;

/** What the person did in a thread as a whole. */
export const ThreadSignals = z.object({
  ms: ms.default(0),
  /** Branches they opened. */
  opened: count.default(0),
  replied: z.boolean().optional(),
});
export type ThreadSignals = z.infer<typeof ThreadSignals>;

const address = z.string().url().max(4096);

export const SeenItem = z.object({
  /** The picture's comparable address (lib/kept.ts mediaKey). */
  key: z.string().min(1).max(4096),
  /** Everything a keep needs, as the page showed it then. */
  source: CaptureSource,
  context: CaptureContext,
  /** The address the page showed, for the Kept state. */
  seenUrl: address.optional(),
  kind: z.enum(["gif", "picture", "video"]),
  /** What a tile can show without the file: a still, or the small clip a GIF's player plays. */
  still: address.optional(),
  clip: address.optional(),
  /** The post it sits in; the unit of PER_THREAD and of ThreadSignals. */
  thread: z.string().min(1).max(200),
  firstAt: z.number(),
  lastAt: z.number(),
  signals: SeenSignals,
});
export type SeenItem = z.infer<typeof SeenItem>;

export const SeenPool = z.object({
  items: z.array(SeenItem).default([]),
  threads: z.record(z.string(), ThreadSignals).default({}),
});
export type SeenPool = z.infer<typeof SeenPool>;

export const emptyPool = (): SeenPool => ({ items: [], threads: {} });

/** A stored pool, with anything unreadable left out rather than refusing the lot. */
export function parsePool(raw: unknown): SeenPool {
  const whole = SeenPool.safeParse(raw ?? {});
  if (whole.success) return whole.data;
  const loose = raw as { items?: unknown; threads?: unknown } | null;
  const items = Array.isArray(loose?.items) ? loose.items.flatMap((i) => (SeenItem.safeParse(i).success ? [SeenItem.parse(i)] : [])) : [];
  return { items, threads: {} };
}

/** A GIF or video that waits for a press, as far as the page showed. */
const waits = (item: Pick<SeenItem, "kind" | "signals">) => item.kind !== "picture" && !item.signals.auto;
const engaged = (t: ThreadSignals | undefined) => !!t && (t.ms >= LINGER_MS || t.opened > 0 || t.replied === true);

export type ReasonId = "upvoted" | "replied" | "replayed" | "opened" | "like" | "unplayed-engaged" | "unplayed" | "new" | "seen";

/**
 * The weights, set by hand (the page's tiers as numbers). They are replaced
 * by fitted ones once there are enough outcomes; until then, about ten keeps
 * per signal is the rule, so only these are used.
 */
export const WEIGHTS = {
  upvoted: 3,
  replied: 3,
  replayed: 2,
  opened: 1.5,
  like: 2,
  unplayedEngaged: 1.5,
  unplayed: 0.5,
  playedOnce: -1.5,
  downvoted: -4,
  pass: -0.75,
  /** Over the whole MAX_AGE_MS. */
  age: -2,
} as const;

export interface Scored {
  interest: number;
  /** The part that counted most, for the line on the tile. */
  reason: ReasonId;
}

export function score(item: SeenItem, thread: ThreadSignals | undefined, now: number): Scored {
  const s = item.signals;
  const parts: Array<[ReasonId, number]> = [];
  if (s.upvoted) parts.push(["upvoted", WEIGHTS.upvoted]);
  if (s.replied) parts.push(["replied", WEIGHTS.replied]);
  if (s.plays >= 2) parts.push(["replayed", WEIGHTS.replayed]);
  if (s.opened > 0) parts.push(["opened", WEIGHTS.opened]);
  if (s.like !== undefined) parts.push(["like", WEIGHTS.like * s.like]);
  const acted = parts.some(([id]) => id !== "like");
  if (waits(item) && s.plays === 0) parts.push(engaged(thread) ? ["unplayed-engaged", WEIGHTS.unplayedEngaged] : ["unplayed", WEIGHTS.unplayed]);
  let interest = parts.reduce((sum, [, w]) => sum + w, 0);
  // Looked at once and left: the person's own no.
  if (waits(item) && s.plays === 1 && !acted) interest += WEIGHTS.playedOnce;
  if (s.downvoted) interest += WEIGHTS.downvoted;
  interest += WEIGHTS.pass * s.passes;
  const age = Math.max(0, now - item.firstAt);
  interest += WEIGHTS.age * Math.min(1, age / MAX_AGE_MS);
  const top = parts.sort((a, b) => b[1] - a[1])[0];
  const reason: ReasonId = top && top[1] > 0 ? top[0] : age < 24 * 3600e3 ? "new" : "seen";
  return { interest, reason };
}

/** The reason in a few words, for a tile. Sentences in the pane say more. */
export function reasonWords(reason: ReasonId, item: Pick<SeenItem, "source">): string {
  switch (reason) {
    case "upvoted":
      return "you upvoted it";
    case "replied":
      return "you replied to it";
    case "replayed":
      return "you played it again";
    case "opened":
      return "you opened it big";
    case "like":
      return "close to what you keep";
    case "unplayed-engaged":
    case "unplayed":
      return "not played yet";
    case "new":
      return "new today";
    default:
      return item.source.community ? `from r/${item.source.community}` : "seen lately";
  }
}

/** Best first; ties go to the one met last. */
export function ranked(pool: SeenPool, now: number): Array<{ item: SeenItem } & Scored> {
  return pool.items
    .map((item) => ({ item, ...score(item, pool.threads[item.thread], now) }))
    .sort((a, b) => b.interest - a.interest || b.item.lastAt - a.item.lastAt);
}

export type Outcome = "kept-page" | "kept-pool" | "not-for-me" | "expired" | "pushed-out";

/** What became of a pooled reaction, with its signals then: the ground truth weights are fitted against later. */
export const OutcomeRecord = z.object({
  at: z.number(),
  outcome: z.enum(["kept-page", "kept-pool", "not-for-me", "expired", "pushed-out"]),
  ageMs: z.number(),
  kind: z.enum(["gif", "picture", "video"]),
  signals: SeenSignals,
  thread: ThreadSignals.optional(),
});
export type OutcomeRecord = z.infer<typeof OutcomeRecord>;

export const outcomeOf = (item: SeenItem, pool: SeenPool, outcome: Outcome, now: number): OutcomeRecord => ({
  at: now,
  outcome,
  ageMs: Math.max(0, now - item.firstAt),
  kind: item.kind,
  signals: item.signals,
  ...(pool.threads[item.thread] ? { thread: pool.threads[item.thread] } : {}),
});

export interface Limits {
  cap: number;
  maxAgeMs: number;
  freshShare: number;
  perThread: number;
}
export const LIMITS: Limits = { cap: CAP, maxAgeMs: MAX_AGE_MS, freshShare: FRESH_SHARE, perThread: PER_THREAD };

/**
 * Brings a pool back inside its limits. Too old goes first; then a thread's
 * surplus, lowest score first; then, over the cap, the lowest score outside
 * the fresh share. A newcomer sits in the fresh share while it is among the
 * newest, and competes on its score once newer ones take its place, so it
 * can only ever push out something that scores lower than it does.
 */
export function settle(pool: SeenPool, now: number, limits: Limits = LIMITS): { pool: SeenPool; left: Array<{ item: SeenItem; outcome: Outcome }> } {
  const left: Array<{ item: SeenItem; outcome: Outcome }> = [];
  let items = pool.items.filter((item) => {
    if (now - item.firstAt <= limits.maxAgeMs) return true;
    left.push({ item, outcome: "expired" });
    return false;
  });
  const worth = (item: SeenItem) => score(item, pool.threads[item.thread], now).interest;
  const lowestFirst = (a: SeenItem, b: SeenItem) => worth(a) - worth(b) || a.firstAt - b.firstAt;
  const drop = (gone: SeenItem[]) => {
    const set = new Set(gone);
    for (const item of gone) left.push({ item, outcome: "pushed-out" });
    items = items.filter((i) => !set.has(i));
  };

  const byThread = new Map<string, SeenItem[]>();
  for (const item of items) byThread.set(item.thread, [...(byThread.get(item.thread) ?? []), item]);
  for (const group of byThread.values()) if (group.length > limits.perThread) drop(group.sort(lowestFirst).slice(0, group.length - limits.perThread));

  if (items.length > limits.cap) {
    const fresh = new Set([...items].sort((a, b) => b.firstAt - a.firstAt).slice(0, Math.floor(limits.cap * limits.freshShare)));
    const judged = items.filter((i) => !fresh.has(i)).sort(lowestFirst);
    drop(judged.slice(0, items.length - limits.cap));
  }

  const live = new Set(items.map((i) => i.thread));
  const threads = Object.fromEntries(Object.entries(pool.threads).filter(([key]) => live.has(key)));
  return { pool: { items, threads }, left };
}

/** One reaction as a page saw it during a visit: what it is, and what happened since the last report. */
export const Sighting = z.object({
  key: z.string().min(1).max(4096),
  source: CaptureSource,
  context: CaptureContext,
  seenUrl: address.optional(),
  kind: z.enum(["gif", "picture", "video"]),
  still: address.optional(),
  clip: address.optional(),
  thread: z.string().min(1).max(200),
  /** Since the last report. */
  onScreenMs: z.number().min(0).max(3600e3),
  plays: z.number().int().min(0).max(100).default(0),
  opened: z.number().int().min(0).max(100).default(0),
  auto: z.boolean().optional(),
  upvoted: z.boolean().optional(),
  downvoted: z.boolean().optional(),
  replied: z.boolean().optional(),
});
export type Sighting = z.infer<typeof Sighting>;

export const ThreadSighting = z.object({
  thread: z.string().min(1).max(200),
  ms: z.number().min(0).max(3600e3).default(0),
  opened: z.number().int().min(0).max(1000).default(0),
  replied: z.boolean().optional(),
});
export type ThreadSighting = z.infer<typeof ThreadSighting>;

const cut = (text: string | undefined, max: number) => (text && text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The conversation, cut to what a tile and a search need: a pool is not an archive. */
function trimmed(context: CaptureContext): CaptureContext {
  return {
    ...context,
    ...(context.postTitle ? { postTitle: cut(context.postTitle, 300)! } : {}),
    ...(context.caption ? { caption: cut(context.caption, 500)! } : {}),
    ...(context.parentText ? { parentText: cut(context.parentText, 500)! } : {}),
    ...(context.postText ? { postText: cut(context.postText, 500)! } : {}),
    ...(context.above ? { above: context.above.slice(0, 2).map((t) => cut(t, 300)!) } : {}),
    replies: context.replies.slice(0, 3).map((t) => cut(t, 300)!),
  };
}

/** Adds what pages reported. A vote the person took back is taken back here too. */
export function observe(pool: SeenPool, sightings: readonly Sighting[], threads: readonly ThreadSighting[], now: number): SeenPool {
  const byKey = new Map(pool.items.map((i) => [i.key, i] as const));
  for (const s of sightings) {
    const had = byKey.get(s.key);
    const before = had?.signals ?? SeenSignals.parse({});
    const onScreenMs = Math.min(MAX_AGE_MS, before.onScreenMs + s.onScreenMs);
    // A scroll past is not a meeting; a play or a vote is, however short the look.
    const acted = s.plays > 0 || s.opened > 0 || s.upvoted || s.replied;
    if (!had && onScreenMs < MIN_ON_SCREEN_MS && !acted) continue;
    const signals: SeenSignals = {
      ...before,
      onScreenMs,
      plays: before.plays + s.plays,
      opened: before.opened + s.opened,
      ...(s.auto || before.auto ? { auto: true } : {}),
    };
    for (const flag of ["upvoted", "downvoted", "replied"] as const) {
      if (s[flag] === true) signals[flag] = true;
      else if (s[flag] === false && flag !== "replied") delete signals[flag];
    }
    byKey.set(s.key, {
      key: s.key,
      source: s.source,
      context: trimmed(s.context),
      ...(s.seenUrl ? { seenUrl: s.seenUrl } : {}),
      kind: s.kind,
      ...(s.still ? { still: s.still } : had?.still ? { still: had.still } : {}),
      ...(s.clip ? { clip: s.clip } : had?.clip ? { clip: had.clip } : {}),
      thread: s.thread,
      firstAt: had?.firstAt ?? now,
      lastAt: now,
      signals,
    });
  }
  const nextThreads = { ...pool.threads };
  for (const t of threads) {
    const before = nextThreads[t.thread] ?? ThreadSignals.parse({});
    nextThreads[t.thread] = { ms: Math.min(MAX_AGE_MS, before.ms + t.ms), opened: before.opened + t.opened, ...(t.replied || before.replied ? { replied: true } : {}) };
  }
  return { items: [...byKey.values()], threads: nextThreads };
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

/** The words around a pooled reaction, for the library's search box. */
export function wordsOf(item: SeenItem): string {
  const c = item.context;
  return fold([c.parentText, c.caption, c.postTitle, c.mediaText, c.flair, item.source.community, item.source.author, ...(c.above ?? [])].filter(Boolean).join(" \n "));
}

/** Every typed word is somewhere around it. */
export function fits(item: SeenItem, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = wordsOf(item);
  return words.every((w) => text.includes(w));
}

/** Why a search found it: the line that holds the first typed word. */
export function fitLine(item: SeenItem, query: string): string | undefined {
  const first = fold(query).split(/\s+/).find(Boolean);
  if (!first) return undefined;
  const c = item.context;
  if (c.parentText && fold(c.parentText).includes(first)) return `in reply to “${cut(c.parentText, 60)}”`;
  if (c.caption && fold(c.caption).includes(first)) return `said with it: “${cut(c.caption, 60)}”`;
  if (c.postTitle && fold(c.postTitle).includes(first)) return `post: “${cut(c.postTitle, 60)}”`;
  return undefined;
}
