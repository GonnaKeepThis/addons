import type { Capture } from "@gonnakeepthis/core";

/** Query keys that only say who sent the link, never what it points at. */
const TRACKING = /^(utm_\w+|fbclid|gclid|igsh|igshid|si|ref|ref_src|ref_url|share_id|context|s|t|cid|mc_cid|mc_eid|_branch_match_id)$/i;
const REDDIT_HOST = /(^|\.)reddit\.com$/;
const X_HOST = /^(mobile\.)?(x|twitter)\.com$/;

/** A YouTube video's id from watch, youtu.be, Shorts, embed and live addresses. */
function youtubeVideo(host: string, url: URL): string | undefined {
  const ok = (id: string | null | undefined) => (id && /^[\w-]{11}$/.test(id) ? id : undefined);
  const h = host.replace(/^(m|music)\./, "");
  if (h === "youtu.be") return ok(url.pathname.slice(1).split("/")[0]);
  if (h !== "youtube.com" && h !== "youtube-nocookie.com") return undefined;
  if (url.pathname === "/watch") return ok(url.searchParams.get("v"));
  return ok(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(url.pathname)?.[1]);
}

/**
 * One key per page, so things kept from the same place group together:
 * a Reddit post (from its thread, feed, comments, or short link), a post
 * on X, a YouTube video (any of its addresses), a local file, or any other
 * page address without its tracking bits.
 */
export function pageKey(address: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol === "file:") return `file:${decodeURIComponent(url.pathname)}`;
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname;
  if (REDDIT_HOST.test(host)) {
    const id = /\/(?:comments|gallery)\/([a-z0-9]+)/i.exec(path)?.[1];
    if (id) return `reddit:${id.toLowerCase()}`;
  }
  if (host === "redd.it") {
    const id = /^\/([a-z0-9]+)/i.exec(path)?.[1];
    if (id) return `reddit:${id.toLowerCase()}`;
  }
  if (host === "v.redd.it") {
    const id = /^\/([a-z0-9]+)/i.exec(path)?.[1];
    if (id) return `v.redd.it:${id}`;
  }
  const yt = youtubeVideo(host, url);
  if (yt) return `youtube:${yt}`;
  if (X_HOST.test(host)) {
    const id = /\/status(?:es)?\/(\d+)/.exec(path)?.[1];
    if (id) return `x:${id}`;
  }
  const params = [...url.searchParams].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${new URLSearchParams(params)}` : "";
  return `${host}${path.replace(/\/+$/, "") || "/"}${query}`;
}

/**
 * Every page an item belongs to: where it was kept, where it was seen
 * again, and for a GIF made from a library video, that video ("item:<id>",
 * which the video itself also carries).
 */
export function pageKeys(c: Pick<Capture, "id" | "source" | "sightings" | "made">): string[] {
  const keys = new Set<string>([`item:${c.id}`]);
  for (const s of [c.source, ...c.sightings.map((x) => x.source)]) {
    const key = pageKey(s.permalink);
    if (key) keys.add(key);
  }
  if (c.made?.fromId) keys.add(`item:${c.made.fromId}`);
  return [...keys];
}

/**
 * How many pictures belong to each page. With `roots` (see versions.ts), the
 * versions of one picture count once: an edit is not a second picture from the post.
 */
export function pageCounts(captures: readonly Capture[], roots?: ReadonlyMap<string, string>): Map<string, number> {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const c of captures)
    for (const k of pageKeys(c)) {
      if (roots) {
        const once = `${roots.get(c.id) ?? c.id} ${k}`;
        if (seen.has(once)) continue;
        seen.add(once);
      }
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  return counts;
}

/** The page an item shares with the most others, and how many items are on it; undefined when it is alone. */
export function mainPage(c: Capture, counts: ReadonlyMap<string, number>): { key: string; count: number } | undefined {
  let best: { key: string; count: number } | undefined;
  for (const key of pageKeys(c)) {
    const count = counts.get(key) ?? 0;
    // A real page wins a tie over the "made from" link, whose label is weaker.
    if (count > 1 && (!best || count > best.count || (count === best.count && best.key.startsWith("item:")))) best = { key, count };
  }
  return best;
}

/** The other items from any page this one was kept from, newest first. */
export function fromSamePage(c: Capture, captures: readonly Capture[]): Capture[] {
  const mine = new Set(pageKeys(c));
  return captures
    .filter((o) => o.id !== c.id && pageKeys(o).some((k) => mine.has(k)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** GIFs made from a video, by the video's library id or its file address. */
export function madeFrom(captures: readonly Capture[], video: { id?: string; originalMediaUrl?: string }): Capture[] {
  return captures
    .filter((c) => c.made && ((video.id && c.made.fromId === video.id) || (!c.made.fromId && video.originalMediaUrl && c.source.originalMediaUrl === video.originalMediaUrl)))
    .sort((a, b) => a.made!.recipe.startMs - b.made!.recipe.startMs);
}

/** Words for a page in a filter chip: the post's title, else the site and path. */
export function pageLabel(key: string, captures: readonly Capture[]): { title: string; where?: string } {
  const on = captures.filter((c) => pageKeys(c).includes(key));
  const video = key.startsWith("item:") ? captures.find((c) => `item:${c.id}` === key) : undefined;
  const sample = video ?? on.find((c) => c.context.postTitle) ?? on[0];
  const where = sample?.source.community ? (sample.source.site === "reddit" ? `r/${sample.source.community}` : sample.source.community) : undefined;
  const title = sample?.context.postTitle ?? (key.startsWith("file:") ? key.slice(key.lastIndexOf("/") + 1) : key.replace(/^[a-z.]+:/, ""));
  return { title, ...(where ? { where } : {}) };
}
