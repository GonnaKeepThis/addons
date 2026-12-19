/**
 * Rebuilds packages/ai/src/kym-data.json, the bundled index that turns a meme
 * name into a checked KnowYourMeme page.
 *
 * Source: Wikidata property P13484 ("Know Your Meme slug"), which is CC0, so
 * the data can ship in the extension. KnowYourMeme itself has no API and its
 * terms rule out scraping, so nothing here talks to KnowYourMeme.
 *
 *   pnpm kym:build
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ENDPOINT = "https://query.wikidata.org/sparql";
const OUT = fileURLToPath(new URL("../../packages/ai/src/kym-data.json", import.meta.url));
const INTERNET_MEME = "Q2927074";

async function sparql(query: string): Promise<Array<Record<string, string>>> {
  const url = `${ENDPOINT}?query=${encodeURIComponent(query)}`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      headers: { accept: "application/sparql-results+json", "user-agent": "gonnakeepthis-kym-index/1.0 (dataset build)" },
    });
    if (response.ok) {
      const json = (await response.json()) as { results: { bindings: Array<Record<string, { value: string }>> } };
      return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
    }
    if (attempt >= 4) throw new Error(`Wikidata answered HTTP ${response.status}`);
    await new Promise((r) => setTimeout(r, attempt * 5000));
  }
}

const qid = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

const labels = await sparql(`SELECT ?i ?k ?l WHERE { ?i wdt:P13484 ?k . OPTIONAL { ?i rdfs:label ?l FILTER(lang(?l)="en") } }`);
const aliases = await sparql(`SELECT ?i ?a WHERE { ?i wdt:P13484 ?k . ?i skos:altLabel ?a FILTER(lang(?a)="en") }`);
const memes = await sparql(`SELECT DISTINCT ?i WHERE { ?i wdt:P13484 ?k . ?i wdt:P31 wd:${INTERNET_MEME} }`);

interface Entry {
  slug: string;
  names: string[];
  meme: boolean;
}
const byItem = new Map<string, Entry>();
const memeItems = new Set(memes.map((m) => qid(m.i!)));
for (const row of labels) {
  const id = qid(row.i!);
  // An item can carry more than one slug; the first is kept.
  if (byItem.has(id)) continue;
  byItem.set(id, { slug: row.k!, names: row.l ? [row.l] : [], meme: memeItems.has(id) });
}
for (const row of aliases) {
  const entry = byItem.get(qid(row.i!));
  if (entry && !entry.names.includes(row.a!)) entry.names.push(row.a!);
}

// [slug, isMeme ? 1 : 0, label, ...aliases], sorted for stable diffs.
const entries = [...byItem.values()]
  .filter((e) => e.names.length > 0)
  .sort((a, b) => a.slug.localeCompare(b.slug))
  .map((e) => [e.slug, e.meme ? 1 : 0, ...e.names]);

const data = {
  source: "Wikidata P13484 (Know Your Meme slug), CC0",
  url: "https://www.wikidata.org/wiki/Property:P13484",
  fetched: new Date().toISOString().slice(0, 10),
  entries,
};
await writeFile(OUT, JSON.stringify(data) + "\n");
console.log(`kym-data.json: ${entries.length} pages`);
