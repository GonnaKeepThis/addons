import { type CaptureContext, cleanText, knownOriginal, type MediaCandidate, type ResolvedCandidate } from "@gonnakeepthis/core";

/**
 * Finding media in Discord's web app (discord.com/channels/...). Class names
 * are hashed and change on every deploy, so everything here keys off ids and
 * hosts, which Discord keeps stable:
 *
 * - A message is li[id="chat-messages-<channel>-<message>"]; its words are
 *   #message-content-<message>, its attachments and embeds sit under
 *   #message-accessories-<message>, the author's name under
 *   #message-username-<message> (only on the first message of a group), and a
 *   reply shows the message it answers under #message-reply-context-<message>.
 * - Uploaded pictures show as media.discordapp.net/attachments/... resized
 *   copies; the same path on cdn.discordapp.com, with only the signature
 *   (ex, is, hm), is the uploaded file. Signatures expire after about a day,
 *   so a kept file is always stored, never re-fetched.
 * - Uploaded videos are a video element whose src is the file itself.
 * - Link previews and GIF-picker GIFs (Tenor, Giphy, KLIPY) go through
 *   Discord's proxy: images-ext-N.discordapp.net/external/<sig>/https/<host>/<path>.
 *   The proxied address names the original after the protocol segment.
 * - Avatars, emoji, stickers, server icons live under other paths and are
 *   never offered.
 */

const MESSAGE = 'li[id^="chat-messages-"]';
const DISCORD_MEDIA = /^(?:cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/;
const KEEPABLE_PATH = /^\/(?:attachments|ephemeral-attachments|external)\//;
/** Signature parameters a cdn.discordapp.com attachment needs; the rest (format, width, height, quality) only resize. */
const SIGNATURE = ["ex", "is", "hm"];

const parse = (url: string): URL | undefined => {
  try {
    return new URL(url, "https://discord.com");
  } catch {
    return undefined;
  }
};

/** A media address Discord serves for a message (an upload or a proxied link), not an avatar or an emoji. */
export function isMessageMedia(url: string): boolean {
  const u = parse(url);
  return !!u && DISCORD_MEDIA.test(u.hostname) && KEEPABLE_PATH.test(u.pathname);
}

/** The address with only the signature left in its query. */
function signedOnly(u: URL): string {
  const out = new URL(u.toString());
  out.search = "";
  for (const key of SIGNATURE) {
    const v = u.searchParams.get(key);
    if (v !== null) out.searchParams.set(key, v);
  }
  return out.toString();
}

/** What Discord's proxy stands in front of: https://images-ext-1.discordapp.net/external/<sig>/[<query>/]https/host/path -> https://host/path[?query]. */
export function proxiedOriginal(url: string): string | undefined {
  const u = parse(url);
  if (!u || !DISCORD_MEDIA.test(u.hostname) || !u.pathname.startsWith("/external/")) return undefined;
  const parts = u.pathname.split("/").slice(3); // ["", "external", sig, ...]
  const at = parts.findIndex((p) => p === "https" || p === "http");
  if (at < 0 || at + 1 >= parts.length) return undefined;
  // A segment before the protocol, starting with %3F, is the original's own query.
  const query = parts.slice(0, at).find((p) => /^%3F/i.test(p));
  try {
    const original = new URL(`${parts[at]}://${parts.slice(at + 1).join("/")}${query ? decodeURIComponent(query) : ""}`);
    return original.toString();
  } catch {
    return undefined;
  }
}

/** The proxy's copy at its full size: the resizing parameters dropped. */
function proxyFull(u: URL): string {
  const out = new URL(u.toString());
  for (const key of ["format", "width", "height", "quality"]) out.searchParams.delete(key);
  // A bare "=" Discord appends after the signature.
  out.searchParams.delete("");
  return out.toString();
}

/**
 * The best file for a piece of message media, and what else to try:
 * an upload is its cdn.discordapp.com file; a proxied link is its own
 * original (Tenor's and Giphy's renditions mapped to the GIF), with the
 * proxy's full-size copy as the fallback when the original's host refuses.
 */
export function originalsFor(url: string): { original: string; fallbacks: string[] } {
  const u = parse(url);
  if (!u || !DISCORD_MEDIA.test(u.hostname)) return { original: url, fallbacks: [] };
  if (/^\/(?:ephemeral-)?attachments\//.test(u.pathname)) {
    const cdn = new URL(signedOnly(u));
    cdn.hostname = "cdn.discordapp.com";
    return { original: cdn.toString(), fallbacks: [] };
  }
  const outside = proxiedOriginal(url);
  if (!outside) return { original: proxyFull(u), fallbacks: [] };
  const gif = knownOriginal(outside);
  const fallbacks = [...new Set([gif && gif !== outside ? outside : undefined, proxyFull(u)].filter((x): x is string => !!x))];
  return { original: gif ?? outside, fallbacks };
}

/** The best address an element shows: for a video its own src, then a source child, then (for a GIF-picker video) the poster. */
function mediaUrl(el: Element): string | undefined {
  if (el.tagName === "VIDEO") {
    const urls = [el.getAttribute("src"), ...[...el.querySelectorAll("source")].map((s) => s.getAttribute("src"))].filter((s): s is string => !!s && !s.startsWith("blob:"));
    return urls.find(isMessageMedia);
  }
  if (el.tagName !== "IMG") return undefined;
  const src = (el as HTMLImageElement).currentSrc || el.getAttribute("src") || "";
  return isMessageMedia(src) ? src : undefined;
}

/** The message item an element belongs to. */
export const messageOf = (el: Element): Element | null => el.closest(MESSAGE);

/** "123", from li#chat-messages-<channel>-<message>. */
export function messageIds(li: Element): { channel: string; message: string } | undefined {
  const m = /^chat-messages-(\d+)-(\d+)$/.exec(li.id);
  return m ? { channel: m[1]!, message: m[2]! } : undefined;
}

/**
 * The picture or video an element stands over. Discord lays an empty link
 * to the original (a.originalLink_*) over every picture, and covers over
 * videos, so the pointer is usually on those: the media is the one piece of
 * message media in the nearest box around them.
 */
function mediaUnder(el: Element): Element | undefined {
  if (el.tagName === "IMG" || el.tagName === "VIDEO") return el;
  const video = el.closest("video");
  if (video) return video;
  let box: Element | null = el;
  for (let level = 0; box && level < 6; level++, box = box.parentElement) {
    if (box.matches(`${MESSAGE}, [id^="message-accessories-"], [role="dialog"], body`)) return undefined;
    const inside = [...box.querySelectorAll("img, video")].filter((m) => mediaUrl(m));
    if (inside.length === 1) return inside[0];
    if (inside.length > 1) return undefined;
  }
  return undefined;
}

export function candidateFor(el: Element): MediaCandidate | undefined {
  const media = mediaUnder(el);
  if (!media) return undefined;
  const li = messageOf(media);
  // The modal that opens a picture big: no message around it, but the file is the same.
  const inViewer = !li && !!media.closest('[role="dialog"]');
  if (!li && !inViewer) return undefined;
  // The small copy of the answered message's picture in a reply's header.
  if (media.closest('[id^="message-reply-context-"]')) return undefined;
  const url = mediaUrl(media);
  if (!url) return undefined;
  // A video upload is kept whole; a GIF-picker video is a GIF.
  const video = media.tagName === "VIDEO" && /^\/(?:ephemeral-)?attachments\//.test(parse(url)!.pathname);
  return video ? { element: media, url, video: true } : { element: media, url };
}

export function findMedia(root: ParentNode): MediaCandidate[] {
  const out: MediaCandidate[] = [];
  for (const el of root.querySelectorAll("img, video")) {
    const c = candidateFor(el);
    if (c) out.push(c);
  }
  return out;
}

export function originalFromDom(candidate: MediaCandidate): string {
  return originalsFor(candidate.url).original;
}

/** A message's own words: its content, without the link that only carries a GIF. */
function wordsOf(li: Element): string | undefined {
  const ids = messageIds(li);
  const content = ids ? li.querySelector(`#message-content-${ids.message}`) : li.querySelector('[id^="message-content-"]');
  return cleanText(content?.textContent);
}

/** The name shown over a message group: the item itself for its first message, else the nearest one above. */
function authorOf(li: Element): string | undefined {
  for (let node: Element | null = li, steps = 0; node && steps < 50; node = node.previousElementSibling, steps++) {
    if (!node.matches(MESSAGE)) continue;
    const name = node.querySelector('[id^="message-username-"]');
    if (name) return cleanText(name.querySelector("[data-text]")?.getAttribute("data-text") ?? name.textContent, 80);
  }
  return undefined;
}

const isGifLink = (text: string) => /^https?:\/\/(?:www\.)?(?:tenor\.com|giphy\.com|media\.giphy\.com|klipy\.com)\/\S+$/i.test(text);

/** "cat dance", from a GIF page's address (tenor.com/view/cat-dance-gif-123, giphy.com/gifs/cat-dance-abc). */
export function gifTitle(link: string): string | undefined {
  const u = parse(link);
  if (!u) return undefined;
  const slug = /^\/(?:[a-z-]+\/)?view\/([^/]+)$/i.exec(u.pathname)?.[1] ?? /^\/(?:gifs|stickers|gif)\/([^/]+)$/i.exec(u.pathname)?.[1];
  if (!slug) return undefined;
  const words = decodeURIComponent(slug)
    .replace(/-gif-\d+$/i, "")
    .replace(/-\d+$/, "")
    .replace(/-[A-Za-z0-9]{8,}$/, (m) => (/\d/.test(m) ? "" : m))
    .split("-")
    .filter(Boolean)
    .join(" ");
  return cleanText(words, 120);
}

/** The text of the messages around one: before (nearest first) and after, skipping ones without words. */
function around(li: Element, before: number, after: number): { above: string[]; below: string[] } {
  const collect = (step: (e: Element) => Element | null, max: number) => {
    const out: string[] = [];
    for (let node = step(li), seen = 0; node && out.length < max && seen < 40; node = step(node), seen++) {
      if (!node.matches(MESSAGE)) continue;
      const w = wordsOf(node);
      if (w && !isGifLink(w)) out.push(w);
    }
    return out;
  };
  return { above: collect((e) => e.previousElementSibling, before), below: collect((e) => e.nextElementSibling, after) };
}

/**
 * The server and channel, from the tab's title: "Discord | #general | ce's server",
 * older "#general | ce's server - Discord". A direct message names a person: left out.
 */
export function placeFromTitle(title: string): { server?: string; channel?: string } {
  const parts = title
    .split(/\s+[|•]\s+|\s+-\s+(?=Discord$)/)
    .map((p) => p.trim())
    .filter((p) => p && p !== "Discord" && !/^\(\d+\)/.test(p));
  const channel = parts.find((p) => p.startsWith("#"));
  if (!channel) return {};
  const server = parts.find((p) => p !== channel && !p.startsWith("@"));
  return { channel: channel.slice(1), ...(server ? { server } : {}) };
}

/** https://discord.com/channels/<guild or @me>/<channel>/<message>. */
export function permalinkFor(li: Element | null, pageUrl: string): string {
  const page = parse(pageUrl);
  const guild = page && /^\/channels\/([^/]+)\//.exec(page.pathname)?.[1];
  const ids = li ? messageIds(li) : undefined;
  if (guild && ids) return `https://discord.com/channels/${guild}/${ids.channel}/${ids.message}`;
  return page?.toString() ?? pageUrl;
}

/** Everything the page says about a piece of media: the message, its author, what it answers, what came after. */
/** The message that holds a file, found by the file's path (for the picture viewer, which shows it outside its message). */
function messageWithFile(doc: Document, url: string): Element | null {
  const u = parse(url);
  if (!u || !/^\/(?:ephemeral-)?attachments\//.test(u.pathname)) return null;
  for (const el of doc.querySelectorAll(`${MESSAGE} img[src], ${MESSAGE} video[src], ${MESSAGE} a[href]`)) {
    const other = parse(el.getAttribute("src") ?? el.getAttribute("href") ?? "");
    if (other?.pathname === u.pathname) return messageOf(el);
  }
  return null;
}

export function resolveCandidate(candidate: MediaCandidate, page: { url: string; title: string }): ResolvedCandidate {
  const li = messageOf(candidate.element) ?? messageWithFile(candidate.element.ownerDocument, candidate.url);
  const { original, fallbacks } = originalsFor(candidate.url);
  const context: CaptureContext = { replies: [] };
  let author: string | undefined;
  if (li) {
    const words = wordsOf(li);
    if (words && isGifLink(words)) {
      const title = gifTitle(words);
      if (title) context.mediaText = title;
    } else if (words) context.caption = words;
    const label = cleanText(candidate.element.getAttribute("alt") ?? candidate.element.getAttribute("aria-label"), 200);
    // Uploads show their file name as alt text ("image.png"): not a description.
    if (label && !context.mediaText && !/^[\w.-]+\.(?:png|jpe?g|gif|webp|mp4|mov|webm|avif)$/i.test(label) && label !== "Image" && label !== "GIF") context.mediaText = label;
    const ids = messageIds(li);
    const replyContext = ids ? li.querySelector(`#message-reply-context-${ids.message}`) : null;
    const answered = cleanText(replyContext?.querySelector('[id^="message-content-"]')?.textContent);
    const { above, below } = around(li, 3, 3);
    if (answered) {
      context.parentText = answered;
      if (above.length) context.above = above;
    } else if (above.length) {
      context.parentText = above[0]!;
      if (above.length > 1) context.above = above.slice(1);
    }
    context.replies = below;
    author = authorOf(li);
  }
  const place = placeFromTitle(page.title);
  return {
    source: {
      site: "discord",
      permalink: permalinkFor(li, page.url),
      originalMediaUrl: original,
      ...(author ? { author } : {}),
      ...(place.channel ? { community: place.server ? `${place.server} #${place.channel}` : `#${place.channel}` } : {}),
      nsfw: false,
      // Servers and direct messages are open to their members only: never read by an AI on its own.
      closed: true,
    },
    context,
    ...(fallbacks.length ? { files: fallbacks } : {}),
  };
}
