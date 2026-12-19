import type { Capture } from "./capture";

/**
 * Original files versus the lesser copies sites show.
 *
 * Reaction hosts show smaller or recompressed renditions of a picture and
 * name them in the URL, so most of the time the full file can be named from
 * the rendition alone. Reddit's own proxy (external-preview.redd.it) is the
 * exception: its addresses are signed hashes, and only the thread data says
 * which file it stands for.
 */

/** The full file a host serves for the same item as `url`, when the URL names a lesser rendition. */
export function knownOriginal(url: string): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  // Giphy: media2.giphy.com/media/[v1.<tracking>/]<id>/<rendition>.webp -> the GIF.
  if (/(^|\.)giphy\.com$/.test(u.hostname)) {
    const m = /\/media\/(?:v1\.[^/]+\/)?([A-Za-z0-9]+)\/[^/]+$/.exec(u.pathname);
    if (m) return `https://i.giphy.com/${m[1]}.gif`;
    // i.giphy.com/<id>.webp|.mp4 -> the GIF.
    // A GIF's page: giphy.com/gifs/[<slug>-]<id>.
    const page = /^\/(?:gifs|stickers)\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/.exec(u.pathname);
    if (/^(www\.)?giphy\.com$/.test(u.hostname) && page) return `https://i.giphy.com/${page[1]}.gif`;
    const bare = /^\/([A-Za-z0-9]+)\.(?:webp|mp4)$/.exec(u.pathname);
    if (u.hostname === "i.giphy.com" && bare) return `https://i.giphy.com/${bare[1]}.gif`;
  }
  // Tenor: media.tenor.com/<id><5-letter rendition code>/<slug>.<ext>; AAAAC is the full GIF,
  // AAAPo the MP4 Discord plays.
  if (u.hostname === "media.tenor.com") {
    const m = /^\/([A-Za-z0-9_-]+)AAA[A-Za-z0-9]{2}\/([^/]+?)(?:\.[a-z0-9]+)?$/.exec(u.pathname);
    if (m) return `https://media.tenor.com/${m[1]}AAAAC/${m[2]}.gif`;
  }
  // Imgur: i.imgur.com/<id>[_]<size letter>.<ext>?... -> the bare id. Imgur serves the
  // original whatever extension is asked for, and .gif keeps animations animated.
  if (u.hostname === "i.imgur.com") {
    const m = /^\/([A-Za-z0-9]{7}|[A-Za-z0-9]{5})(?:_?[sbtmlhd])?\.(?:jpe?g|png|gif|webp)$/.exec(u.pathname);
    if (m) return `https://i.imgur.com/${m[1]}.gif`;
  }
  // Reddit: preview.redd.it/[<slug>-v0-]<id>.<ext>?width=... -> i.redd.it/<id>.<ext>.
  // i.redd.it serves only the bare id: with the slug it answers 403.
  if (u.hostname === "preview.redd.it") {
    const file = /^\/([^/]+)\.([a-z0-9]+)$/i.exec(u.pathname);
    const id = file?.[1]!.split("-").pop();
    if (file && id) return `https://i.redd.it/${id}.${file[2]}`;
  }
  return undefined;
}

/** Reddit's image proxy: a resized or recompressed copy whose original only the thread data names. */
export const isRedditProxy = (url: string): boolean => {
  try {
    return new URL(url).hostname === "external-preview.redd.it";
  } catch {
    return false;
  }
};

/**
 * Whether `url` is a lesser copy that a better original may replace: a
 * rendition with a known original, or Reddit's proxy.
 */
export function isLesserCopy(url: string): boolean {
  if (isRedditProxy(url)) return true;
  const original = knownOriginal(url);
  if (original === undefined || original === url) return false;
  // Imgur serves the same original under any extension: only a size letter marks a thumbnail.
  if (original.startsWith("https://i.imgur.com/")) {
    // Ids are 7 (or old 5) characters; one more letter, or _ and a letter, is a size.
    const stem = new URL(url).pathname.slice(1).replace(/\.[a-z]+$/i, "");
    return stem.length === 8 || stem.length === 6 || stem.includes("_");
  }
  return true;
}

/**
 * Whether an item may still have a better original: its file came from a
 * lesser copy and no original has replaced it yet. (Other places it was
 * seen are where the original may be looked up, not a reason by themselves.)
 */
export function mayHaveBetter(capture: Capture): boolean {
  if (capture.source.site === "import" || capture.media.originalFoundAt) return false;
  // Made here (a GIF maker cut, an AI edit) it is its own original: its source is what it was made from.
  if (capture.made || capture.edited) return false;
  return isLesserCopy(capture.source.originalMediaUrl);
}
