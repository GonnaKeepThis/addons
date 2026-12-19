import type { Capture } from "@gonnakeepthis/core";
import MiniSearch from "minisearch";
import { allTags, normalizeTag } from "./edit";
import { pageKeys } from "./pages";

interface Doc {
  id: string;
  tags: string;
  title: string;
  community: string;
  context: string;
  notes: string;
  ai: string;
  /** Words read off the picture on the device (Capture.pictureText). */
  text: string;
  /** What the person typed before picking it (usage.recent[].query). */
  found: string;
  /** What the person answered with it (usage.recent[].replyTo). */
  answered: string;
}

const FIELDS = ["tags", "title", "community", "context", "notes", "ai", "text", "found", "answered"] as const;

function toDoc(c: Capture): Doc {
  return {
    id: c.id,
    tags: allTags(c).join(" "),
    title: c.context.postTitle ?? "",
    community: [c.source.community, c.source.author, c.source.site, ...c.sightings.map((s) => s.source.community)]
      .filter(Boolean)
      .join(" "),
    // Every conversation the file was kept from, so a repost's thread finds it too.
    context: [c.context.flair, ...(c.context.above ?? []), c.context.caption, c.context.mediaText, c.context.parentText, ...c.context.replies, ...c.sightings.flatMap((s) => [s.context.postTitle, s.context.parentText, ...s.context.replies])]
      .filter(Boolean)
      .join(" \n "),
    notes: c.user.notes ?? "",
    ai: [c.ai?.description, c.ai?.imageText, c.ai?.meme?.name].filter(Boolean).join(" "),
    text: c.pictureText?.text ?? "",
    // The person's own use: what they typed before picking it, and what they answered with it.
    found: (c.usage.recent ?? []).map((u) => u.query).filter(Boolean).join(" \n "),
    answered: (c.usage.recent ?? []).map((u) => u.replyTo).filter(Boolean).join(" \n "),
  };
}

/** Letters that are their own letter, not a base letter plus a mark, so NFD leaves them whole. */
const OWN_LETTERS: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", ß: "ss", æ: "ae", œ: "oe", þ: "th", ı: "i", ħ: "h", ŀ: "l" };

/** Lowercase, without diacritics: "Łódź" is found by "lodz", "Straße" by "strasse", "Øresund" by "oresund". */
export function foldTerm(term: string): string {
  return term
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[łøđðßæœþıħŀ]/g, (ch) => OWN_LETTERS[ch] ?? ch);
}

/** Query parameters that say where a link was shared from, not which page it is. */
const TRACKING = /^(utm(_\w+)?|ref|ref_src|ref_source|share_id|context|si|s|t|igshid|fbclid|gclid|feature|rdt|correlation_id)$/i;

/**
 * A pasted address, reduced so the same page matches however it was written: no scheme, no www/old/new/np
 * or m. host prefix, no fragment, trailing slash or sharing parameters. The query that names the page stays
 * (watch?v=, item?id=), and so does the path's case except on Reddit, where it means nothing.
 * Undefined when the text is not one address.
 */
export function addressKey(text: string): string | undefined {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return undefined;
  try {
    const url = new URL(t);
    const host = url.hostname.toLowerCase().replace(/^(www|old|new|np|m)\./, "");
    let path = decodeURIComponent(url.pathname).replace(/\/+$/, "");
    if (/(^|\.)reddit\.com$|^redd\.it$/.test(host)) path = path.toLowerCase();
    const query = [...url.searchParams]
      .filter(([k]) => !TRACKING.test(k))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join("&");
    return `${host}${path}${query ? `?${query}` : ""}`;
  } catch {
    return undefined;
  }
}

/** Every address a picture is known by: where it was kept, its file's address, and each place it was seen again. */
function addressesOf(c: Capture): string[] {
  return [c.source.permalink, c.source.originalMediaUrl, ...c.sightings.map((s) => s.source.permalink)]
    .map((a) => (a ? addressKey(a) : undefined))
    .filter((a): a is string => !!a);
}

export interface SearchQuery {
  text?: string;
  /** Every listed tag must be present (AND). */
  tags?: readonly string[];
  favouritesOnly?: boolean;
  /** Only this kind of media. */
  format?: MediaFormat;
  /** Only items kept from this site (Capture.source.site). */
  site?: string;
  /** Only items from this page (see pageKey / pageKeys). */
  page?: string;
  /**
   * Order when there is no search text. Default "newest". "top" is the
   * library's default: see topSections. "last-used" puts the latest sent
   * first. "frecent" (the picker's order) ranks by use count and how
   * recently, and also weighs text matches by it.
   */
  sort?: LibrarySort;
  /** Clock for "frecent" and "top". */
  now?: Date;
  /** No close matches when nothing matches exactly. */
  strict?: boolean;
}

export type LibrarySort = "top" | "newest" | "most-used" | "last-used" | "frecent" | "biggest";

export type MediaFormat = "picture" | "gif" | "video";

/** Still picture, animated picture (GIF, animated WebP/PNG) or video. */
export function mediaFormat(c: Capture): MediaFormat {
  if (c.media.mimeType.startsWith("video/")) return "video";
  return c.media.animated ? "gif" : "picture";
}

/**
 * In-memory full-text index over the library. The text index is built on
 * the first text search, not up front: browsing and sorting need only the
 * records, so the library's first screen does not wait for indexing.
 */
export class LibraryIndex {
  readonly #byId = new Map<string, Capture>();
  readonly #mini = new MiniSearch<Doc>({
    fields: [...FIELDS],
    storeFields: [],
    // "ceausescu" finds "Ceaușescu", "creme" finds "crème": people type names without diacritics.
    processTerm: foldTerm,
    searchOptions: {
      // What is written on the picture is how people remember it ("ceausescu"), as strong as a title.
      boost: { tags: 3, found: 3, title: 2, text: 2, community: 1.5, ai: 1.5 },
      prefix: true,
      // One typo only in words of five letters or more: in a four-letter word
      // one typo makes another word ("fine" would find "nine lives"). Shorter
      // typos go to the close matches below, which say they are close.
      fuzzy: (term) => (term.length >= 5 ? 0.2 : false),
      combineWith: "AND",
    },
  });

  #loose = false;

  /** True when the last text search found nothing exact and returned close matches instead. */
  get lastWasLoose(): boolean {
    return this.#loose;
  }

  /** False until the first text search; until then edits only touch #byId. */
  #indexed = false;

  constructor(captures: readonly Capture[] = []) {
    for (const c of captures) this.#byId.set(c.id, c);
  }

  /** Builds the text index now; call when idle so the first keystroke does not wait. */
  warm(): void {
    this.#ensureIndexed();
  }

  #ensureIndexed(): void {
    if (this.#indexed) return;
    this.#indexed = true;
    this.#mini.addAll([...this.#byId.values()].map(toDoc));
  }

  /** One picture by id. */
  get(id: string): Capture | undefined {
    return this.#byId.get(id);
  }

  /** Every picture held, in no particular order. */
  all(): Capture[] {
    return [...this.#byId.values()];
  }

  get size(): number {
    return this.#byId.size;
  }

  upsert(capture: Capture): void {
    const known = this.#byId.has(capture.id);
    this.#byId.set(capture.id, capture);
    if (!this.#indexed) return;
    if (known) this.#mini.discard(capture.id);
    this.#mini.add(toDoc(capture));
  }

  remove(id: string): void {
    if (!this.#byId.delete(id) || !this.#indexed) return;
    this.#mini.discard(id);
  }

  /**
   * Text matches are ordered by relevance, nudged up by use and favourites.
   * With no text, the chosen sort applies.
   */
  search(query: SearchQuery = {}): Capture[] {
    const text = query.text?.trim() ?? "";
    const required = (query.tags ?? []).map(normalizeTag);
    const keep = (c: Capture) =>
      (!query.favouritesOnly || c.user.favourite) &&
      (!query.format || mediaFormat(c) === query.format) &&
      (!query.site || c.source.site === query.site) &&
      (!query.page || pageKeys(c).includes(query.page)) &&
      required.every((t) => allTags(c).includes(t));

    const now = (query.now ?? new Date()).getTime();
    const boost = query.sort === "frecent" ? (c: Capture) => 1 + frecency(c, now) * 0.25 : useBoost;

    // A pasted link asks "do I have this?": the pictures kept from that page (or a thread under it), or none.
    // Never the words in it ("www", "reddit", "com"), which match half the library.
    const address = addressKey(text);
    if (address) {
      this.#loose = false;
      // A thread under the page counts too (a comment under a pasted post), unless the page is named by its query.
      const under = `${address}/`;
      const matches = (a: string) => a === address || (!address.includes("?") && a.startsWith(under));
      return [...this.#byId.values()]
        .filter((c) => keep(c) && addressesOf(c).some(matches))
        .sort((a, b) => boost(b) - boost(a) || b.createdAt.localeCompare(a.createdAt));
    }
    if (text) {
      this.#ensureIndexed();
      const rank = (hits: ReturnType<MiniSearch<Doc>["search"]>) =>
        hits
          .map((hit) => ({ hit, capture: this.#byId.get(String(hit.id)) }))
          .filter((r): r is { hit: typeof r.hit; capture: Capture } => !!r.capture && keep(r.capture))
          .sort((a, b) => b.hit.score * boost(b.capture) - a.hit.score * boost(a.capture))
          .map((r) => r.capture);
      const exact = rank(this.#mini.search(text));
      this.#loose = false;
      if (exact.length || query.strict) return exact;
      // Nothing for every word as typed: forgive a typo or two, take any of the
      // words, and look for the moods a plain word usually means ("happy" finds
      // "celebration"). Shown to the user as close matches.
      const loose = rank(
        this.#mini.search(expandSynonyms(text), {
          combineWith: "OR",
          prefix: true,
          fuzzy: (term) => (term.length >= 4 ? 2 : term.length === 3 ? 1 : false),
        }),
      );
      this.#loose = loose.length > 0;
      return loose;
    }
    this.#loose = false;
    const all = [...this.#byId.values()].filter(keep);
    if (query.sort === "frecent") return byFrecency(all, now);
    if (query.sort === "top") return topSections(all, now).flatMap((s) => s.items);
    if (query.sort === "biggest") return all.sort(biggest);
    return all.sort(query.sort === "most-used" ? mostUsed : query.sort === "last-used" ? lastUsed : newest);
  }
}

const DAY = 864e5;

/**
 * How likely the user wants this one now: uses count with diminishing
 * returns, a recent use counts most and fades over a couple of weeks, and a
 * fresh save gets a small nudge so new items show up before their first use.
 */
export function frecency(c: Capture, now: number): number {
  const lastUsed = c.usage.lastUsedAt ? Date.parse(c.usage.lastUsedAt) : NaN;
  const sinceUse = Number.isNaN(lastUsed) ? Infinity : Math.max(0, now - lastUsed) / DAY;
  const sinceSave = Math.max(0, now - Date.parse(c.createdAt)) / DAY;
  return (
    Math.log1p(c.usage.count) +
    2 * Math.exp(-sinceUse / 14) +
    0.5 * Math.exp(-sinceSave / 7) +
    (c.user.favourite ? 0.5 : 0)
  );
}

function byFrecency(list: Capture[], now: number): Capture[] {
  const score = new Map(list.map((c) => [c.id, frecency(c, now)]));
  return list.sort((a, b) => score.get(b.id)! - score.get(a.id)! || newest(a, b));
}

/** A use counts half after this many days. */
const USE_HALF_LIFE_DAYS = 30;

/**
 * Uses, each fading with its age (half after a month), so the go-tos follow
 * how often you reach for something more than how lately: six uses last
 * month outrank one yesterday, a habit from last year fades out. Uses older
 * than the kept history (Usage.recent) count at the oldest one's age.
 */
export function useScore(c: Capture, now: number): number {
  const weight = (at: string | undefined) => {
    const t = at ? Date.parse(at) : NaN;
    return Number.isNaN(t) ? 0.25 : 0.5 ** (Math.max(0, now - t) / DAY / USE_HALF_LIFE_DAYS);
  };
  const recent = c.usage.recent;
  const older = Math.max(0, c.usage.count - recent.length);
  const oldest = recent[0]?.at ?? c.usage.lastUsedAt;
  return recent.reduce((sum, e) => sum + weight(e.at), 0) + older * weight(oldest);
}

/** How long a keep counts as just kept, and how many show as such. */
export const JUST_KEPT_DAYS = 2;
export const JUST_KEPT_MAX = 12;
/** Go-tos shown above everything else; the rest are one click away in "Most used". */
export const GO_TOS_MAX = 24;
/** Recent: the last few sent, if sent within this many days. */
export const RECENT_MAX = 6;
export const RECENT_DAYS = 7;

export interface TopSection {
  /**
   * "recent": the last few sent, latest first. "go-to": used before, by how
   * often, fading with age (useScore). "new": kept in the last two days and
   * not used yet. "rest": everything else, newest first.
   */
  id: "recent" | "go-to" | "new" | "rest";
  items: Capture[];
  /** "go-to" only: used items left out of the section (they are in "rest"). */
  more?: number;
}

/** Section sizes; a surface with less room (the picker, the popup) asks for fewer. */
export interface SectionSizes {
  recent?: number;
  goTos?: number;
  justKept?: number;
}

/**
 * The default order everywhere (library, picker, popup, sidebar), in up to
 * four plain sections instead of one blended score nobody can predict:
 * Recent, Your go-tos, Just kept, Everything else. Each item shows once, in
 * the first section that takes it. With nothing used yet it is simply
 * newest first, one section. A keep from today stays near the top until it
 * is used (then it is recent) or two days old, so a fresh keep never sinks
 * under the regulars.
 */
export function topSections(list: readonly Capture[], now: number, sizes: SectionSizes = {}): TopSection[] {
  const used = list.filter((c) => c.usage.count > 0);
  if (!used.length) return [{ id: "rest", items: [...list].sort(newest) }];
  const recent = used
    .filter((c) => c.usage.lastUsedAt && now - Date.parse(c.usage.lastUsedAt) < RECENT_DAYS * DAY)
    .sort(lastUsed)
    .slice(0, sizes.recent ?? RECENT_MAX);
  const taken = new Set(recent.map((c) => c.id));
  const others = used.filter((c) => !taken.has(c.id));
  const score = new Map(others.map((c) => [c.id, useScore(c, now)]));
  const goTos = others.sort((a, b) => score.get(b.id)! - score.get(a.id)! || lastUsed(a, b)).slice(0, sizes.goTos ?? GO_TOS_MAX);
  for (const c of goTos) taken.add(c.id);
  const fresh = list
    .filter((c) => c.usage.count === 0 && now - Date.parse(c.createdAt) < JUST_KEPT_DAYS * DAY)
    .sort(newest)
    .slice(0, sizes.justKept ?? JUST_KEPT_MAX);
  for (const c of fresh) taken.add(c.id);
  const rest = list.filter((c) => !taken.has(c.id)).sort(newest);
  const sections: TopSection[] = [];
  if (recent.length) sections.push({ id: "recent", items: recent });
  if (goTos.length) sections.push({ id: "go-to", items: goTos, ...(others.length > goTos.length ? { more: others.length - goTos.length } : {}) });
  if (fresh.length) sections.push({ id: "new", items: fresh });
  if (rest.length) sections.push({ id: "rest", items: rest });
  return sections;
}

const useBoost = (c: Capture) => 1 + Math.log1p(c.usage.count) * 0.25 + (c.user.favourite ? 0.25 : 0);

const newest = (a: Capture, b: Capture) => b.createdAt.localeCompare(a.createdAt);

/** What takes the most room first: the order for making room. */
const biggest = (a: Capture, b: Capture) => b.media.byteSize - a.media.byteSize || newest(a, b);

function lastUsed(a: Capture, b: Capture): number {
  return (b.usage.lastUsedAt ?? "").localeCompare(a.usage.lastUsedAt ?? "") || newest(a, b);
}

function mostUsed(a: Capture, b: Capture): number {
  return (
    b.usage.count - a.usage.count ||
    Number(b.user.favourite) - Number(a.user.favourite) ||
    (b.usage.lastUsedAt ?? "").localeCompare(a.usage.lastUsedAt ?? "") ||
    newest(a, b)
  );
}

/**
 * Plain words people type for a mood, and the tags the library and the AI
 * use for it. Only used when a search finds nothing as typed.
 */
const SYNONYMS: Record<string, string[]> = {
  happy: ["celebration", "wholesome", "joy", "excited", "yay"],
  glad: ["celebration", "wholesome", "joy"],
  yay: ["celebration", "excited", "joy"],
  sad: ["crying", "disappointed", "sadness"],
  cry: ["crying", "sad", "sadness"],
  angry: ["rage", "angry", "mad", "furious"],
  mad: ["rage", "angry", "furious"],
  lol: ["funny", "laughing", "lmao"],
  laugh: ["laughing", "funny", "lmao"],
  funny: ["laughing", "lmao", "lol"],
  yes: ["agree", "approval", "nod", "agreement"],
  agree: ["agreement", "approval", "nod", "yes"],
  no: ["disagree", "nope", "refusal"],
  nope: ["disagree", "refusal", "no"],
  wtf: ["confusion", "disbelief", "shock", "what"],
  what: ["confusion", "disbelief"],
  shocked: ["shock", "surprise", "disbelief"],
  wow: ["surprise", "shock", "impressed"],
  love: ["wholesome", "heart", "affection"],
  cute: ["wholesome", "aww", "adorable"],
  tired: ["exhausted", "sleepy", "done"],
  bored: ["boredom", "waiting", "unimpressed"],
  scared: ["fear", "panic", "nervous"],
  nervous: ["anxiety", "panic", "sweating"],
  awkward: ["cringe", "embarrassed"],
  embarrassed: ["cringe", "awkward"],
  smart: ["thinking", "galaxy brain", "clever"],
  think: ["thinking", "hmm", "doubt"],
  sure: ["sarcasm", "doubt"],
  thanks: ["thank you", "gratitude", "appreciation"],
  bye: ["leaving", "goodbye", "nope"],
  fail: ["fail", "facepalm", "disaster"],
  oops: ["fail", "facepalm", "mistake"],
};

/** The search text plus the moods its words stand for. */
export function expandSynonyms(text: string): string {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const extra = words.flatMap((w) => SYNONYMS[foldTerm(w)] ?? []);
  return [...words, ...extra].join(" ");
}
