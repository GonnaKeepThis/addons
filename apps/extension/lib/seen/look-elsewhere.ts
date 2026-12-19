/**
 * "Look elsewhere": from one picture or a few, the search words they share,
 * and places to run that search in a tab of the person's own. The product
 * asks no site for anything here; it only writes an address and opens it,
 * and the Keep button does the rest on the page that opens.
 */

/** What is known about one picture, kept or only seen. */
export interface Facts {
  /** A name it goes by (a meme's name), when known. */
  name?: string | undefined;
  /** Titles, words on the picture, what it answered. */
  texts: ReadonlyArray<string | undefined>;
  /** The person's own tags. */
  tags?: readonly string[];
  community?: string | undefined;
  site?: string | undefined;
}

export interface Look {
  words: string[];
  /** A Reddit community most of them came from. */
  community?: string;
}

/** Words that say nothing about a picture, in the languages the first users write. */
const DULL = new Set(
  `the and for you your with this that when from have just what was are not but they his her she him its out about who how why all can will one got get like been were them then than too very into over more most some any had has did does doing our their there here would could should because while where which also only even still much many
  und der die das ein eine ist nicht mit auf für von dem den des sich auch als wie bei aus nach noch nur wenn oder aber was wir ihr mein dein sein
  este sunt care pentru din când cand dar sau mai fost într intr prin după dupa asta acest acea ești esti avea fără fara doar ceva cum unde nici când
  reddit meme memes gif gifs reaction reactions comment post lol lmao image picture pic video`.split(/\s+/),
);

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

const wordsIn = (text: string | undefined): string[] => (text ? (fold(text).match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !DULL.has(w) && !/^\d+$/.test(w)) : []);

const bag = (f: Facts) => new Set([...f.texts.flatMap(wordsIn), ...(f.tags ?? []).flatMap(wordsIn), ...wordsIn(f.name)]);

/** At most this many words: a search box narrows fast. */
const MAX_WORDS = 3;

/**
 * The words a search for more of these should start from. A word counts
 * when most of the picked pictures have it, and more the rarer it is in the
 * rest of the library; the person's own tags and a shared name come first.
 * Nothing leaves the device to work this out.
 */
export function lookFor(picked: readonly Facts[], library: readonly Facts[]): Look {
  if (!picked.length) return { words: [] };
  const need = Math.ceil(picked.length / 2);
  const bags = picked.map(bag);
  const libraryBags = library.map(bag);
  const total = libraryBags.length;
  const seenIn = (word: string) => libraryBags.reduce((n, b) => n + (b.has(word) ? 1 : 0), 0);

  const scores = new Map<string, number>();
  const tagged = new Set(picked.flatMap((f) => (f.tags ?? []).flatMap(wordsIn)));
  const named = new Set(picked.flatMap((f) => wordsIn(f.name)));
  for (const word of new Set(bags.flatMap((b) => [...b]))) {
    const here = bags.reduce((n, b) => n + (b.has(word) ? 1 : 0), 0);
    if (here < need) continue;
    const rare = Math.log((total + 2) / (seenIn(word) + 1));
    scores.set(word, (here / picked.length) * rare * (named.has(word) ? 3 : tagged.has(word) ? 2 : 1));
  }
  // Ties keep the order the words came in, so the same pictures always give the same search.
  const words = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_WORDS)
    .map(([w]) => w);

  const communities = new Map<string, number>();
  for (const f of picked) if (f.community && (f.site ?? "reddit") === "reddit") communities.set(f.community, (communities.get(f.community) ?? 0) + 1);
  const [community, count] = [...communities.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  return { words, ...(community && count! >= need ? { community } : {}) };
}

/** What they share, in one sentence for the sheet. */
export function sharedLine(picked: readonly Facts[], look: Look): string {
  if (picked.length < 2) return look.words.length ? "Words from its title, the words on it and what it answered." : "Nothing to go on yet. Type a few words.";
  const from = look.community ? picked.filter((f) => f.community === look.community).length : 0;
  const parts = [from ? `${from} of your ${picked.length} came from r/${look.community}` : "", look.words.length ? `most of them share ${look.words.length === 1 ? "this word" : "these words"}` : ""].filter(Boolean);
  return parts.length ? `${parts.join(", and ")}.` : "They share no words. Type a few.";
}

export interface Place {
  id: string;
  label: string;
  url: string;
}

const q = (words: readonly string[]) => encodeURIComponent(words.join(" "));
const slug = (words: readonly string[]) => words.map((w) => encodeURIComponent(w.trim().replace(/\s+/g, "-"))).join("-");

/** Where the search can run, best guess first. Every address is the site's own search page. */
export function places(look: Look): Place[] {
  const words = look.words.map((w) => w.trim()).filter(Boolean);
  if (!words.length && !look.community) return [];
  const out: Place[] = [];
  if (look.community) {
    const c = encodeURIComponent(look.community);
    out.push({
      id: "reddit-community",
      label: `Reddit, in r/${look.community}`,
      url: words.length ? `https://www.reddit.com/r/${c}/search/?q=${q(words)}&restrict_sr=1&type=media` : `https://www.reddit.com/r/${c}/top/?t=month`,
    });
  }
  if (words.length) {
    out.push(
      { id: "reddit", label: "Reddit, everywhere", url: `https://www.reddit.com/search/?q=${q(words)}&type=media` },
      { id: "giphy", label: "giphy.com", url: `https://giphy.com/search/${slug(words)}` },
      { id: "tenor", label: "tenor.com", url: `https://tenor.com/search/${slug(words)}-gifs` },
      { id: "images", label: "Google Images", url: `https://www.google.com/search?udm=2&q=${q(words)}` },
    );
  }
  return out;
}
