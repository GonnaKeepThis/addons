/**
 * Suggests reactions from the user's own library for the comment they are
 * replying to. Everything here runs on the device, from records the library
 * already holds: nothing is sent anywhere, and nothing is stored but the
 * uses the picker already records.
 *
 * Signals, strongest first:
 *  1. What you reached for before in the same kind of moment (each use keeps
 *     the text it replied to, `UseEvent.replyTo`).
 *  2. Words shared with the comments you used it on before.
 *  3. The item's stances (AI intents, or your own tags from the intent list)
 *     against the situation, through a situation -> stance table that starts
 *     from a prior and is reweighed by your own picks.
 *  4. The conversation it was kept from: a reaction found as a reply to bad
 *     news is likely a reply to bad news.
 *  5. Words in its title, tags and notes.
 *  6. Frecency, so an empty or unreadable comment falls back to the usual order.
 *
 * The template index is left out, and the vocabulary is split in two
 * (situations.ts).
 */
import type { Capture } from "@gonnakeepthis/core";
import { frecency } from "../search";
import { readSituation, type Situation, SITUATIONS, type SituationScores, STANCE_PRIOR } from "./situations";

/** Hand-set; the local evaluation (stats.ts) says whether they beat plain frecency. */
const W_PERSONAL = 0.32;
const W_PAST_TEXT = 0.28;
const W_STANCE = 0.18;
const W_KEPT_FROM = 0.1;
const W_DOC_TEXT = 0.07;
const W_FRECENCY = 0.05;
/** How many of your own picks it takes to outweigh the prior table for a situation. */
const PRIOR_STRENGTH = 3;
/** A use fades to half its weight after this many days. */
const USE_HALF_LIFE_DAYS = 90;

const DAY = 864e5;

interface Use {
  situations: SituationScores;
  weight: number;
}

interface Item {
  capture: Capture;
  stances: Map<string, number>;
  uses: Use[];
  /** Situation -> summed weight of your uses in it. */
  bySituation: Map<Situation, number>;
  pastTokens: Set<string>;
  keptFrom: SituationScores;
  keptTokens: Set<string>;
  docTokens: Set<string>;
  frecency: number;
}

export interface Suggestion {
  capture: Capture;
  score: number;
  /** One short line on why, for the tile's tooltip. Empty when only frecency placed it. */
  why: string;
  /** Whether the reply context moved it, rather than frecency alone. */
  fromContext: boolean;
}

export interface Reading {
  situations: Array<{ situation: Situation; score: number }>;
  /** Whether anything in the comment was usable: a situation or a word some item shares. */
  usable: boolean;
}

/**
 * Built once per picker session from the whole library. A few thousand items
 * with up to 20 uses each is a few milliseconds of regexes.
 */
export class SuggestModel {
  readonly #items: Item[];
  readonly #df = new Map<string, number>();
  /** Situation -> stance -> P(stance | situation), max scaled to 1. */
  readonly #stanceFit = new Map<Situation, Map<string, number>>();
  readonly #maxFrecency: number;

  constructor(captures: readonly Capture[], now: Date = new Date(), vocabulary?: ReadonlySet<string>) {
    const t = now.getTime();
    const vocab = vocabulary ?? defaultVocabulary();
    this.#items = captures.map((c) => toItem(c, t, vocab));
    for (const item of this.#items) {
      for (const tok of new Set([...item.pastTokens, ...item.keptTokens, ...item.docTokens])) this.#df.set(tok, (this.#df.get(tok) ?? 0) + 1);
    }
    this.#maxFrecency = Math.max(1e-9, ...this.#items.map((i) => i.frecency));
    this.#learnStanceFit();
  }

  get size(): number {
    return this.#items.length;
  }

  /** P(stance | situation): the prior table, reweighed by which stances you actually picked in each situation. */
  #learnStanceFit(): void {
    const counts = new Map<Situation, Map<string, number>>();
    for (const item of this.#items) {
      if (!item.stances.size) continue;
      const stanceMass = [...item.stances.values()].reduce((a, b) => a + b, 0);
      for (const use of item.uses) {
        for (const [s, sw] of use.situations) {
          const row = counts.get(s) ?? new Map<string, number>();
          for (const [stance, w] of item.stances) row.set(stance, (row.get(stance) ?? 0) + (use.weight * sw * w) / stanceMass);
          counts.set(s, row);
        }
      }
    }
    for (const s of SITUATIONS) {
      const prior = STANCE_PRIOR[s];
      const priorMass = prior.reduce((sum, _, i) => sum + priorWeight(i), 0);
      const row = new Map<string, number>();
      prior.forEach((stance, i) => row.set(stance, (PRIOR_STRENGTH * priorWeight(i)) / priorMass));
      for (const [stance, n] of counts.get(s) ?? []) {
        row.set(stance, (row.get(stance) ?? 0) + n);
      }
      const max = Math.max(...row.values());
      this.#stanceFit.set(s, new Map([...row].map(([k, v]) => [k, v / max])));
    }
  }

  /** What the comment reads as; for tests and the picker's header. */
  read(replyTo: string): Reading {
    const situations = readSituation(replyTo);
    const tokens = tokenSet(replyTo);
    const usable = situations.size > 0 || [...tokens].some((t) => this.#df.has(t));
    return { situations: [...situations].map(([situation, score]) => ({ situation, score })).sort((a, b) => b.score - a.score), usable };
  }

  /** The whole library, best fit for this reply first; ties keep frecency order. */
  suggest(replyTo: string): Suggestion[] {
    const ctx = readSituation(replyTo);
    const ctxMass = [...ctx.values()].reduce((a, b) => a + b, 0);
    const tokens = tokenSet(replyTo);
    const n = this.#items.length + 1;
    const idf = (tok: string) => Math.log(n / ((this.#df.get(tok) ?? 0) + 0.5));
    let ctxIdf = 0;
    for (const tok of tokens) ctxIdf += Math.max(idf(tok), 0.1);

    const out: Suggestion[] = this.#items.map((item) => {
      const parts: Array<[weight: number, value: number, why: string]> = [];
      if (ctxMass > 0) {
        // 1. Your own uses in this kind of moment.
        let personal = 0;
        let bestSit: Situation | undefined;
        let bestSitValue = 0;
        for (const [s, w] of ctx) {
          const mass = item.bySituation.get(s) ?? 0;
          const v = (w * mass) / (mass + 1);
          personal += v;
          if (v > bestSitValue) [bestSit, bestSitValue] = [s, v];
        }
        parts.push([W_PERSONAL, personal / ctxMass, bestSit ? `you used it for ${bestSit} before` : ""]);

        // 3. Stances that fit the situation.
        let stance = 0;
        let bestPair = "";
        let bestPairValue = 0;
        for (const [s, w] of ctx) {
          const fit = this.#stanceFit.get(s)!;
          for (const [st, sw] of item.stances) {
            const v = w * sw * (fit.get(st) ?? 0);
            if (v > bestPairValue) [bestPair, bestPairValue] = [`“${st}” for ${s}`, v];
            stance = Math.max(stance, v);
          }
        }
        parts.push([W_STANCE, stance, bestPair]);

        // 4. Kept from the same kind of conversation.
        let kept = 0;
        let keptSit: Situation | undefined;
        for (const [s, w] of ctx) {
          const v = w * (item.keptFrom.get(s) ?? 0);
          if (v > kept) [kept, keptSit] = [v, s];
        }
        parts.push([W_KEPT_FROM * 0.6, kept, keptSit ? `kept from a reply to ${keptSit}` : ""]);
      }
      // 2, 4, 5. Shared words.
      const [past, pastWords] = overlap(tokens, item.pastTokens, idf, ctxIdf);
      parts.push([W_PAST_TEXT, past, pastWords.length ? `you sent it in a reply about “${pastWords.join(", ")}”` : ""]);
      const [keptText, keptWords] = overlap(tokens, item.keptTokens, idf, ctxIdf);
      parts.push([W_KEPT_FROM * 0.4, keptText, keptWords.length ? `kept from a thread about “${keptWords.join(", ")}”` : ""]);
      const [doc, docWords] = overlap(tokens, item.docTokens, idf, ctxIdf);
      parts.push([W_DOC_TEXT, doc, docWords.length ? `shares words with this reply: “${docWords.join(", ")}”` : ""]);

      let contextScore = 0;
      let why = "";
      let whyValue = 0;
      for (const [w, v, reason] of parts) {
        contextScore += w * v;
        if (reason && w * v > whyValue) [why, whyValue] = [reason, w * v];
      }
      const score = contextScore + W_FRECENCY * (item.frecency / this.#maxFrecency);
      return { capture: item.capture, score: round4(score), why, fromContext: contextScore > 0.01 };
    });
    // Frecency breaks ties, so a comment nothing fits leaves the usual order.
    return out.sort((a, b) => b.score - a.score || b.capture.usage.count - a.capture.usage.count);
  }
}

const priorWeight = (rank: number) => 1 - 0.1 * Math.min(rank, 6);

function toItem(c: Capture, now: number, vocab: ReadonlySet<string>): Item {
  const stances = new Map<string, number>();
  (c.ai?.intents ?? []).forEach((it, i) => stances.set(it, Math.max(stances.get(it) ?? 0, 1 - 0.15 * Math.min(i, 4))));
  // Your own tags win: a tag from the intent list is a stance you chose.
  for (const tag of c.user.tags) if (vocab.has(tag)) stances.set(tag, 1);

  const uses: Use[] = [];
  const bySituation = new Map<Situation, number>();
  const past: string[] = [];
  for (const u of c.usage.recent) {
    if (!u.replyTo) continue;
    const age = Math.max(0, now - Date.parse(u.at)) / DAY;
    const weight = Number.isFinite(age) ? 0.5 ** (age / USE_HALF_LIFE_DAYS) : 0.5;
    const situations = readSituation(u.replyTo);
    uses.push({ situations, weight });
    for (const [s, w] of situations) bySituation.set(s, (bySituation.get(s) ?? 0) + w * weight);
    past.push(u.replyTo);
  }

  const keptTexts = [c.context.parentText, ...c.sightings.map((s) => s.context.parentText)].filter((t): t is string => !!t);
  const keptFrom = new Map<Situation, number>();
  for (const text of keptTexts) for (const [s, w] of readSituation(text)) keptFrom.set(s, Math.max(keptFrom.get(s) ?? 0, w));

  const doc = [
    c.context.postTitle,
    c.context.caption,
    c.context.mediaText,
    c.user.notes,
    ...c.user.tags,
    ...(c.ai?.tags ?? []),
    ...(c.ai?.intents ?? []),
    c.ai?.description,
    c.ai?.imageText,
    c.ai?.meme?.name,
  ];
  return {
    capture: c,
    stances,
    uses,
    bySituation,
    pastTokens: tokenSet(past.join(" ")),
    keptFrom,
    keptTokens: tokenSet([...keptTexts, c.context.postTitle ?? "", ...c.sightings.map((s) => s.context.postTitle ?? "")].join(" ")),
    docTokens: tokenSet(doc.filter(Boolean).join(" ")),
    frecency: frecency(c, now),
  };
}

let vocabCache: Set<string> | undefined;
function defaultVocabulary(): Set<string> {
  if (!vocabCache) vocabCache = new Set(Object.values(STANCE_PRIOR).flat());
  return vocabCache;
}

function overlap(ctx: Set<string>, doc: Set<string>, idf: (t: string) => number, ctxIdf: number): [number, string[]] {
  if (ctxIdf === 0 || doc.size === 0) return [0, []];
  let s = 0;
  const words: string[] = [];
  for (const t of ctx) {
    if (doc.has(t)) {
      s += Math.max(idf(t), 0.1);
      words.push(t);
    }
  }
  return [Math.min(1, (s / ctxIdf) * 2), words.sort().slice(0, 3)];
}

const STOP = new Set(
  `a an and are as at be but by for from has have i i'm im in is it it's its me my
  of on or so that the this to was we were what when with you your just like they them he she his her
  do does did not no yes our out up about all can will would if then than there their been more some get got again still
  und der die das ist nicht ein eine ich du sie wir mit auf für
  și să nu ce de la în cu pe mai că am un o`.split(/\s+/),
);

export function tokenSet(s: string): Set<string> {
  const out = new Set<string>();
  for (let w of s.toLowerCase().split(/[^\p{L}\p{N}']+/u)) {
    w = w.replace(/^'+|'+$/g, "");
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(stem(w));
  }
  return out;
}

/** Drops a plural or -ing/-ed ending; enough for word overlap. */
function stem(w: string): string {
  for (const suf of ["ing", "ed", "es", "s"]) {
    if (w.length > suf.length + 3 && w.endsWith(suf)) return w.slice(0, -suf.length);
  }
  return w;
}

const round4 = (f: number) => Math.round(f * 1e4) / 1e4;
