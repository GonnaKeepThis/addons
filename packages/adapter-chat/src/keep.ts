import { type CaptureContext, cleanText, type ComposerSite, knownOriginal, type MediaCandidate, mediaNear, type ResolvedCandidate, type SiteAdapter } from "@gonnakeepthis/core";
import { whatsapp } from "./sites";

/**
 * Keep buttons in chat apps whose pictures the page itself decrypts
 * (WhatsApp Web; Telegram Web would fit the same mould). The page
 * reads the file (ResolvedCandidate.pageFile); the context is the message's
 * words and the ones around it. Chats are private: every keep is closed.
 */
export interface ChatKeepSpec {
  site: string;
  matches: string[];
  /** A message, around its media. */
  message: string;
  /** The message's own words, inside it. */
  words: string;
  /** Who wrote it, when the page says. */
  author?(message: Element): string | undefined;
  /** The message's own address, when the site has one; else the page. */
  permalink?(message: Element, pageUrl: string): string | undefined;
  /**
   * The address that names the file for good: for chats whose files are
   * blob: addresses, one made from the message's own id, so the Keep button
   * knows it again after a reload. Else what the page shows.
   */
  original?(element: Element, shown: string): string | undefined;
  /** An address this site shows message media at (blob:, its own file host). */
  media(url: URL): boolean;
  composer: ComposerSite;
}

function shownUrl(el: Element): string | undefined {
  const base = el.ownerDocument.baseURI;
  const raw =
    el.tagName === "IMG"
      ? (el as HTMLImageElement).currentSrc || el.getAttribute("src")
      : el.getAttribute("src") ?? el.querySelector("source")?.getAttribute("src") ?? (el as HTMLVideoElement).currentSrc;
  if (!raw || raw.startsWith("data:")) return undefined;
  try {
    return new URL(raw, base).toString();
  } catch {
    return undefined;
  }
}

/** Messages listed around one, nearest first, by walking the list's rows. */
function neighbours(message: Element, spec: ChatKeepSpec, dir: -1 | 1, max: number): string[] {
  const all = [...message.ownerDocument.querySelectorAll(spec.message)];
  const at = all.indexOf(message);
  const out: string[] = [];
  for (let i = at + dir; i >= 0 && i < all.length && out.length < max; i += dir) {
    const w = cleanText(all[i]!.querySelector(spec.words)?.textContent);
    if (w) out.push(w);
  }
  return out;
}

/** What the page reads for a keep: the lasting file address when it is readable, else what it shows (a blob:). */
function pageFileFor(original: string, shown: string): { pageFile?: string } {
  if (readByPage(original) && !original.includes("message=")) return { pageFile: original };
  return readByPage(shown) ? { pageFile: shown } : {};
}

/** Files only the page can read: what it decrypted into blob: addresses. */
export const readByPage = (url: string) => /^blob:/.test(url);

export function chatKeepAdapter(spec: ChatKeepSpec): SiteAdapter {
  const candidateFor = (el: Element): MediaCandidate | undefined => {
    const ours = (m: Element) => {
      const u = shownUrl(m);
      return !!u && spec.media(new URL(u));
    };
    const media = mediaNear(el, ours, `${spec.message}, body`);
    if (!media || !media.closest(spec.message)) return undefined;
    const url = shownUrl(media);
    if (!url || !spec.media(new URL(url))) return undefined;
    const box = media.getBoundingClientRect();
    // Avatars, emoji and the blurred preview before a download are small.
    if (box.width && box.height && (box.width < 80 || box.height < 60)) return undefined;
    // A picture shown bigger than it is: the chat's small preview, not the picture (WhatsApp before it loads the full one).
    const natural = media.tagName === "IMG" ? (media as HTMLImageElement).naturalWidth : 0;
    if (natural && box.width && natural < box.width * 0.8) return undefined;
    const video = media.tagName === "VIDEO" && !(media as HTMLVideoElement).loop;
    return video ? { element: media, url, video: true } : { element: media, url };
  };
  const original = (c: MediaCandidate) => spec.original?.(c.element, c.url) ?? knownOriginal(c.url) ?? c.url;
  return {
    site: spec.site,
    ...(spec.composer.sends ? { sends: spec.composer.sends } : {}),
    matches: spec.matches,
    findMedia: (root) => [...root.querySelectorAll("img, video")].flatMap((el) => candidateFor(el) ?? []),
    candidateFor,
    originalGuesses: (c) => [original(c)],
    async resolve(candidate): Promise<ResolvedCandidate> {
      const message = candidate.element.closest(spec.message)!;
      const pageUrl = location.href;
      const context: CaptureContext = { replies: [] };
      const words = cleanText(message.querySelector(spec.words)?.textContent);
      if (words) context.caption = words;
      const above = neighbours(message, spec, -1, 3);
      if (above.length) {
        context.parentText = above[0]!;
        if (above.length > 1) context.above = above.slice(1);
      }
      context.replies = neighbours(message, spec, 1, 3);
      const author = spec.author?.(message);
      const originalUrl = original(candidate);
      return {
        source: {
          site: spec.site,
          permalink: spec.permalink?.(message, pageUrl) ?? pageUrl,
          originalMediaUrl: originalUrl,
          ...(author ? { author } : {}),
          nsfw: false,
          closed: true,
        },
        context,
        // A blob: the page hands it over.
        ...pageFileFor(originalUrl, candidate.url),
      };
    },
    findComposer: (doc) => spec.composer.findComposer?.(doc),
    insertIntoComposer: (file, composer) => spec.composer.insertIntoComposer(file, composer),
  };
}

const isBlob = (u: URL) => u.protocol === "blob:";

/**
 * A lasting name for a file a chat shows at a blob: address: the page, the
 * message's id, and which of its pictures. Not an address to fetch; it lets
 * the Keep button know the picture again after a reload.
 */
function byMessage(page: string, el: Element, message: string, attrs: string | string[], chat?: string): string | undefined {
  const m = el.closest(message);
  const id = m && [attrs].flat().map((a) => m.getAttribute(a)).find(Boolean);
  if (!m || !id) return undefined;
  const n = [...m.querySelectorAll("img, video")].filter((x) => !(x.getAttribute("src") ?? "").startsWith("data:")).indexOf(el);
  const u = new URL(page);
  if (chat) u.searchParams.set("chat", chat);
  u.searchParams.set("message", id);
  if (n > 0) u.searchParams.set("n", String(n));
  return u.toString();
}

/**
 * WhatsApp Web: a message is div[data-id]; its words are .copyable-text,
 * whose data-pre-plain-text names the sender ("[12:00, 10/12/2026] Ana: ").
 * Pictures and GIFs (played as videos) are blob: addresses once downloaded;
 * before that, a blurred data: preview, which is never offered.
 */
export const whatsappKeep = chatKeepAdapter({
  site: "whatsapp",
  matches: ["https://web.whatsapp.com/*"],
  message: "div[data-id]",
  words: "span.selectable-text, .copyable-text span[dir]",
  author: (m) => /\]\s*([^:]+):\s*$/.exec(m.querySelector("[data-pre-plain-text]")?.getAttribute("data-pre-plain-text") ?? "")?.[1]?.trim(),
  original: (el) => byMessage("https://web.whatsapp.com/", el, "div[data-id]", "data-id"),
  media: isBlob,
  composer: whatsapp,
});
