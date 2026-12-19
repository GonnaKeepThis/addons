import data from "./kym-data.json";

/**
 * Links a meme name to KnowYourMeme. KnowYourMeme has no API and its terms
 * rule out scraping, so the checked pages come from Wikidata's CC0 mapping of
 * items to KnowYourMeme slugs (property P13484), bundled in kym-data.json and
 * rebuilt with `pnpm kym:build`. A name the index does not know gets a search
 * link instead, labelled as such.
 */

export function kymSearchUrl(memeName: string): string {
  return `https://knowyourmeme.com/search?q=${encodeURIComponent(memeName.trim())}`;
}

/** Wikidata's formatter URL for P13484. */
export function kymPageUrl(slug: string): string {
  return `https://knowyourmeme.com/memes/${slug.split("/").map(encodeURIComponent).join("/")}`;
}

export interface MemeReference {
  url: string;
  /** True for a page from the index, false for a search link. */
  verified: boolean;
}

/** Lowercase, no accents or punctuation, no leading "the" or trailing "meme". */
export function normalizeMemeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "")
    .replace(/ (meme|memes|template|reaction|gif)$/, "")
    .trim();
}

type Row = [slug: string, meme: 0 | 1, label: string, ...aliases: string[]];

let index: Map<string, { slug: string; rank: number }> | undefined;

/**
 * Name to slug. When two pages share a name, an item Wikidata calls an
 * internet meme beats anything else, and a label beats an alias.
 */
function getIndex() {
  if (index) return index;
  index = new Map();
  for (const [slug, meme, ...names] of data.entries as Row[]) {
    names.forEach((name, i) => {
      const key = normalizeMemeName(name);
      if (key.length < 3) return;
      const rank = (meme ? 0 : 2) + (i === 0 ? 0 : 1);
      const known = index!.get(key);
      if (!known || rank < known.rank) index!.set(key, { slug, rank });
    });
  }
  return index;
}

/** Name variants worth looking up: as given, without a parenthetical, and the parenthetical itself. */
function candidates(name: string): string[] {
  const out = [name];
  const paren = /^(.*?)\s*[([](.+?)[)\]]\s*$/.exec(name);
  if (paren) out.push(paren[1]!, paren[2]!);
  for (const sep of [" / ", " aka ", " a.k.a. "]) {
    if (name.toLowerCase().includes(sep)) out.push(...name.split(new RegExp(sep.replace(/\./g, "\\."), "i")));
  }
  return out;
}

/** The checked KnowYourMeme page for a meme name, if the index has one. */
export function findKymSlug(memeName: string): string | undefined {
  const idx = getIndex();
  for (const c of candidates(memeName)) {
    const hit = idx.get(normalizeMemeName(c));
    if (hit) return hit.slug;
  }
  return undefined;
}

/** A page link when the index knows the name, otherwise a search link. */
export function memeReference(memeName: string): MemeReference {
  const slug = findKymSlug(memeName);
  return slug ? { url: kymPageUrl(slug), verified: true } : { url: kymSearchUrl(memeName), verified: false };
}

/** True for a link this module would produce as a checked page. */
export const isKymPage = (url: string | undefined) => !!url && url.startsWith("https://knowyourmeme.com/memes/");

/** Where the bundled index comes from, for the about text. */
export const KYM_INDEX = { source: data.source, url: data.url, fetched: data.fetched, size: data.entries.length };

/** Below this the library labels the meme name as a guess. */
export const MEME_GUESS_THRESHOLD = 0.6;
