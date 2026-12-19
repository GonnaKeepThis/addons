import { type CaptureContext, cleanText, type MediaCandidate, type ResolvedCandidate } from "@gonnakeepthis/core";

/**
 * Finding media on X (x.com, twitter.com). Class names are generated, so
 * everything keys off data-testid, which X's own tests rely on:
 *
 * - A post is article[data-testid="tweet"]; its own link is the one around
 *   its time element (/<handle>/status/<id>); its words are
 *   [data-testid="tweetText"].
 * - Photos are pbs.twimg.com/media/<id>?format=jpg&name=small; name=orig is
 *   the uploaded file.
 * - GIFs are a looping video whose src is video.twimg.com/tweet_video/<id>.mp4:
 *   a plain file, kept as it is.
 * - Videos stream from blob: addresses: not offered (whole videos would need
 *   an address the page does not show).
 */

/** Signed in, a post is article[data-testid="tweet"]; signed out, X serves newer markup with a bare article. */
const POST = "article";

const parse = (url: string): URL | undefined => {
  try {
    return new URL(url, "https://x.com");
  } catch {
    return undefined;
  }
};

export const postOf = (el: Element): Element | null => el.closest(POST);

/** pbs.twimg.com/media/<id>, at any size or format, as its uploaded file. */
export function photoOriginal(url: string): string | undefined {
  const u = parse(url);
  if (!u || u.hostname !== "pbs.twimg.com") return undefined;
  const m = /^\/media\/([A-Za-z0-9_-]+)(?:\.(jpg|jpeg|png|webp))?$/.exec(u.pathname);
  if (!m) return undefined;
  let format = u.searchParams.get("format") ?? m[2] ?? "jpg";
  if (format === "webp" || format === "jpeg") format = "jpg";
  return `https://pbs.twimg.com/media/${m[1]}?format=${format}&name=orig`;
}

/** video.twimg.com/tweet_video/<id>.mp4: an X GIF. */
export const isGifVideo = (url: string) => {
  const u = parse(url);
  return !!u && u.hostname === "video.twimg.com" && /^\/tweet_video\/[^/]+\.mp4$/.test(u.pathname);
};

function videoSrc(video: Element): string | undefined {
  const urls = [video.getAttribute("src"), ...[...video.querySelectorAll("source")].map((s) => s.getAttribute("src"))];
  return urls.find((u): u is string => !!u && isGifVideo(u));
}

export function candidateFor(el: Element): MediaCandidate | undefined {
  const media = el.tagName === "IMG" || el.tagName === "VIDEO" ? el : el.closest("video") ?? el.closest('[data-testid="videoPlayer"]')?.querySelector("video");
  if (!media) return undefined;
  // In a post, or in the photo viewer that opens over the page.
  if (!postOf(media) && !media.closest('[aria-modal="true"], [role="dialog"]')) return undefined;
  if (media.tagName === "VIDEO") {
    const src = videoSrc(media);
    return src ? { element: media, url: src } : undefined;
  }
  const src = (media as HTMLImageElement).currentSrc || media.getAttribute("src") || "";
  // Avatars, emoji and link-card images use other paths.
  return photoOriginal(src) ? { element: media, url: src } : undefined;
}

export function findMedia(root: ParentNode): MediaCandidate[] {
  const out: MediaCandidate[] = [];
  for (const el of root.querySelectorAll("img, video")) {
    const c = candidateFor(el);
    if (c) out.push(c);
  }
  return out;
}

export const originalFromDom = (candidate: MediaCandidate): string => photoOriginal(candidate.url) ?? candidate.url;

/** The post's own link: the one around its time element. */
export function statusOf(post: Element): { handle: string; id: string } | undefined {
  const all = [...post.querySelectorAll("a[href]")];
  // A quoted post sits in its own div[role=link]; signed out, X may wrap the whole post in one, so fall back to every link.
  const own = all.filter((a) => !a.closest('div[role="link"]'));
  const links = own.length ? [...own, ...all] : all;
  // The time's link first; signed out, the photo links (/status/<id>/photo/1) name the post too.
  for (const a of [...links.filter((a) => a.querySelector("time")), ...links]) {
    const m = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/.exec(parse(a.getAttribute("href") ?? "")?.pathname ?? "");
    if (m) return { handle: m[1]!, id: m[2]! };
  }
  return undefined;
}

/** "1.2K" -> 1200. */
export function count(text: string | null | undefined): number | undefined {
  const m = /^([\d.,]+)\s*([KkMm])?$/.exec((text ?? "").trim());
  if (!m) return undefined;
  const n = Number.parseFloat(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * (m[2] ? (/k/i.test(m[2]) ? 1_000 : 1_000_000) : 1));
}

/** A post's words, without a quoted post's. */
function wordsOf(post: Element): string | undefined {
  const texts = [...post.querySelectorAll('[data-testid="tweetText"]')].filter((t) => !t.closest('div[role="link"]'));
  // Signed out there are no test ids; the post's words carry their language.
  return cleanText((texts[0] ?? post.querySelector("[lang]:not(html)"))?.textContent);
}

/** Posts listed around one in a thread, nearest first. */
function neighbours(post: Element, dir: -1 | 1, max: number): string[] {
  const cell = post.closest('[data-testid="cellInnerDiv"]');
  const out: string[] = [];
  if (!cell) return out;
  for (let node = dir < 0 ? cell.previousElementSibling : cell.nextElementSibling, seen = 0; node && out.length < max && seen < 20; node = dir < 0 ? node.previousElementSibling : node.nextElementSibling, seen++) {
    const other = node.querySelector(POST);
    const w = other && wordsOf(other);
    if (w) out.push(w);
  }
  return out;
}

export function resolveCandidate(candidate: MediaCandidate, pageUrl: string): ResolvedCandidate {
  const post = postOf(candidate.element);
  const status = post ? statusOf(post) : undefined;
  const page = parse(pageUrl);
  const onStatusPage = page && /\/status\/\d+/.test(page.pathname);
  const context: CaptureContext = { replies: [] };
  if (post) {
    const words = wordsOf(post);
    if (words) context.caption = words;
    const alt = cleanText(candidate.element.getAttribute("alt"), 300);
    if (alt && alt !== "Image" && alt !== "Embedded video" && alt !== "GIF") context.mediaText = alt;
    const likes = count(post.querySelector('[data-testid="like"], [data-testid="unlike"]')?.textContent);
    if (likes !== undefined) context.score = likes;
    // In a conversation the posts above are what this one answers; on a feed they are strangers.
    if (onStatusPage) {
      const above = neighbours(post, -1, 3);
      if (above.length) {
        context.parentText = above[0]!;
        if (above.length > 1) context.above = above.slice(1);
      }
      context.replies = neighbours(post, 1, 3);
    }
  }
  return {
    source: {
      site: "x",
      permalink: status ? `https://x.com/${status.handle}/status/${status.id}` : (page?.toString() ?? pageUrl),
      originalMediaUrl: originalFromDom(candidate),
      ...(status ? { author: status.handle } : {}),
      nsfw: false,
    },
    context,
  };
}
