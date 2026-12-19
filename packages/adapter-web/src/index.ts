import { type CaptureContext, knownOriginal, type MediaCandidate, type ResolvedCandidate, type SiteAdapter } from "@gonnakeepthis/core";

/**
 * The fallback adapter for any page without a site adapter: the right-click
 * "Keep this" path. It knows nothing about the site, so it reads what every
 * page has: the page title, the media's alt text, a caption next to it, and a
 * bigger original when the picture links to one.
 */

export const WEB_SITE = "web";

const MEDIA = "img, video, picture source, video source";
const IMAGE_FILE = /\.(gif|png|jpe?g|webp|avif|mp4|webm)(?:[?#]|$)/i;
/** Text further up than this is the page, not the picture's caption. */
const MAX_CAPTION_SCOPE = 1500;
const MAX_TEXT = 400;

const clean = (text: string | null | undefined, max = MAX_TEXT) => {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

const absolute = (url: string, base: string) => {
  try {
    return new URL(url, base).toString();
  } catch {
    return undefined;
  }
};

/** Every URL an element can show: src, currentSrc, each srcset entry, a poster. */
function urlsOf(el: Element, base: string): string[] {
  const out: string[] = [];
  const add = (u: string | null | undefined) => {
    const a = u ? absolute(u, base) : undefined;
    if (a) out.push(a);
  };
  add((el as HTMLImageElement).currentSrc);
  add(el.getAttribute("src"));
  for (const part of (el.getAttribute("srcset") ?? "").split(",")) add(part.trim().split(/\s+/)[0]);
  if (el instanceof HTMLVideoElement) add(el.getAttribute("poster"));
  return out;
}

/** The element showing `srcUrl`: what the user right-clicked, as far as the page can tell. */
export function findMediaElement(root: Document, srcUrl: string): Element | undefined {
  const base = root.baseURI;
  const target = absolute(srcUrl, base) ?? srcUrl;
  const search = (scope: Document | ShadowRoot): Element | undefined => {
    for (const el of scope.querySelectorAll(MEDIA)) {
      if (urlsOf(el, base).includes(target)) {
        // A <source> stands for its <picture>'s <img> or its <video>.
        if (el.tagName === "SOURCE") return el.parentElement?.querySelector("img") ?? el.parentElement ?? el;
        return el;
      }
    }
    return undefined;
  };
  const found = search(root);
  if (found) return found;
  // Players keep their <video> in an open shadow root (Reddit's shreddit-player).
  const walk = (scope: Document | ShadowRoot): Element | undefined => {
    for (const el of scope.querySelectorAll("*")) {
      if (!el.shadowRoot) continue;
      const hit = search(el.shadowRoot) ?? walk(el.shadowRoot);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(root);
}

/** A link around the picture that points at a media file: usually the full-size original. */
function linkedOriginal(el: Element, base: string): string | undefined {
  const href = el.closest("a[href]")?.getAttribute("href");
  const url = href ? absolute(href, base) : undefined;
  return url && /^https?:/.test(url) && IMAGE_FILE.test(new URL(url).pathname) ? url : undefined;
}

/** Moved to core, where the library's original-quality pass uses it too. */
export { knownOriginal };

function meta(doc: Document, ...names: string[]): string | undefined {
  for (const n of names) {
    const v = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.getAttribute("content");
    if (v?.trim()) return v.trim();
  }
  return undefined;
}

/** Text around the media: a figcaption, or the nearest small ancestor with words in it. */
function nearbyText(el: Element): string | undefined {
  const figcaption = el.closest("figure")?.querySelector("figcaption")?.textContent;
  if (clean(figcaption)) return clean(figcaption);
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    if (node === el.ownerDocument.body) break;
    const text = clean(node.textContent, MAX_CAPTION_SCOPE + 1);
    if (text.length > MAX_CAPTION_SCOPE) break;
    if (text.length >= 12) return clean(text);
  }
  return undefined;
}

/** "imgur.com" for "https://www.imgur.com/...". */
export const hostLabel = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

/** Where a page is, for the library: "r/aww" on a subreddit page, else the host. */
export const placeLabel = (url: string) => {
  try {
    const u = new URL(url);
    const sub = /(^|\.)reddit\.com$/.test(u.hostname) ? u.pathname.match(/^\/r\/([A-Za-z0-9_]+)/)?.[1] : undefined;
    return sub ? `r/${sub}` : hostLabel(url);
  } catch {
    return undefined;
  }
};

export interface Located {
  /** The page or frame the media is in. */
  pageUrl: string;
  /** What the browser says was clicked. */
  srcUrl: string;
  element?: Element | undefined;
}

/** Source and context for media found on an arbitrary page. */
export function describe(doc: Document, at: Located): ResolvedCandidate {
  const base = doc.baseURI;
  const el = at.element;
  const picked = (el && linkedOriginal(el, base)) ?? at.srcUrl;
  const original = knownOriginal(picked) ?? picked;
  const title = clean(meta(doc, "og:title", "twitter:title") ?? doc.title, 300);
  // A link to a picture ("Keep the linked picture") has no element to describe, but has its link text.
  const link = el ? undefined : [...doc.querySelectorAll("a[href]")].find((a) => absolute(a.getAttribute("href")!, base) === at.srcUrl);
  const mediaText = el
    ? clean(el.getAttribute("alt") || el.getAttribute("title") || el.getAttribute("aria-label"))
    : clean(link?.textContent || link?.getAttribute("title"));
  const caption = el ? nearbyText(el) : link?.parentElement ? nearbyText(link) : undefined;
  const rating = meta(doc, "rating")?.toLowerCase() ?? "";
  const author = meta(doc, "author", "article:author", "twitter:creator");
  const community = placeLabel(at.pageUrl);

  const context: CaptureContext = { replies: [] };
  if (title) context.postTitle = title;
  if (caption && caption !== mediaText && caption !== title) context.caption = caption;
  if (mediaText) context.mediaText = mediaText;
  return {
    source: {
      site: WEB_SITE,
      permalink: at.pageUrl,
      originalMediaUrl: original,
      ...(community ? { community } : {}),
      ...(author && !/^https?:/.test(author) ? { author: clean(author, 80) } : {}),
      nsfw: rating === "adult" || rating.startsWith("rta-5042"),
    },
    context,
  };
}

/** The generic adapter as a SiteAdapter, for code that takes any adapter. */
export const webAdapter: SiteAdapter = {
  site: WEB_SITE,
  matches: ["http://*/*", "https://*/*"],
  findMedia(root) {
    return [...root.querySelectorAll("img, video")].flatMap((element) => {
      const url = urlsOf(element, element.ownerDocument.baseURI)[0];
      return url ? [{ element, url }] : [];
    });
  },
  candidateFor(element) {
    if (!element.matches("img, video")) return undefined;
    const url = urlsOf(element, element.ownerDocument.baseURI)[0];
    return url ? { element, url } : undefined;
  },
  async resolve(candidate: MediaCandidate) {
    const doc = candidate.element.ownerDocument;
    return describe(doc, { pageUrl: doc.location?.href ?? doc.baseURI, srcUrl: candidate.url, element: candidate.element });
  },
  async insertIntoComposer() {
    return { status: "unsupported", reason: "this site has no adapter; the picture was copied instead" };
  },
};
