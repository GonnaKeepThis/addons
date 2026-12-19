import type { CaptureSource } from "@gonnakeepthis/core";

/**
 * How each site names its places and people, for captions in the library
 * and the picker. Pure, so content scripts can import it cheaply.
 */
const SITES: Record<string, { name: string; community?: (c: string) => string; author?: (a: string) => string; thread?: string }> = {
  reddit: { name: "Reddit", community: (c) => `r/${c}`, author: (a) => `u/${a}` },
  bluesky: { name: "Bluesky", author: (a) => `@${a}` },
  // The community is "<server> #<channel>"; the author is the name the server shows.
  discord: { name: "Discord", thread: "conversation" },
  x: { name: "X", author: (a) => `@${a}`, thread: "post" },
  whatsapp: { name: "WhatsApp", thread: "chat" },
  // Frames and cuts taken from a playing video; the author is the channel.
  youtube: { name: "YouTube", thread: "video" },
  // Kept with the right-click menu; the community is the page's host.
  web: { name: "the web", thread: "page" },
  // Bulk imports from the user's own files; the community is the folder.
  import: { name: "your files", community: (c) => `📁 ${c}` },
};

/** Files imported from disk have no page to go back to. */
export const hasPage = (source: Pick<CaptureSource, "site" | "permalink">) => /^https?:/.test(source.permalink);

/** What the place a capture came from is called: "thread" on discussion sites, "page" on the open web. */
export const threadWord = (source: Pick<CaptureSource, "site">) => SITES[source.site]?.thread ?? "thread";

/** "r/funny", or the site's name when it has no communities ("Bluesky"), or the raw site id. */
export function placeLabel(source: Pick<CaptureSource, "site" | "community">): string {
  const site = SITES[source.site];
  if (source.community) return site?.community?.(source.community) ?? source.community;
  return site?.name ?? source.site;
}

/** "Reddit", "Bluesky", "the web", "your files", or the raw site id. */
export const siteName = (site: string): string => SITES[site]?.name ?? site;

/** "u/someone", "@someone.bsky.social". */
export function authorLabel(source: Pick<CaptureSource, "site" | "author">): string | undefined {
  if (!source.author) return undefined;
  return SITES[source.site]?.author?.(source.author) ?? source.author;
}
