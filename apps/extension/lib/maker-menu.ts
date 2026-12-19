/** Right-click "Make from this video", on any page. */
export const MAKER_MENU = "gonnakeepthis-make-gif";

const PAGES = ["http://*/*", "https://*/*"];
const REDDIT_POST = /^https?:\/\/(?:[a-z]+\.)?reddit\.com\/(?:r\/[^/]+\/)?comments\/[a-z0-9]+/i;

interface Menus {
  create(props: { id: string; title: string; contexts: string[]; documentUrlPatterns?: string[] }): unknown;
}

export function registerMakerMenu(menus: Menus): void {
  menus.create({ id: MAKER_MENU, title: "Make from this video", contexts: ["video"], documentUrlPatterns: PAGES });
}

/**
 * Where the maker should open for a right-clicked video. A plain file is
 * downloaded; a Reddit player streams, so its post is opened instead; any
 * other streaming player (blob: address) is not something the maker can
 * read yet, and the page says so.
 */
export function makerUrlFor(info: { srcUrl?: string; pageUrl?: string; frameUrl?: string }): string {
  const q = new URLSearchParams();
  const src = info.srcUrl ?? "";
  const page = info.frameUrl ?? info.pageUrl;
  if (/^https?:/.test(src) && !/\.m3u8|\.mpd/i.test(src)) {
    q.set("url", src);
    if (page) q.set("page", page);
  } else if (page && REDDIT_POST.test(page)) {
    q.set("url", page);
  } else {
    q.set("unsupported", "stream");
    if (page) q.set("page", page);
  }
  return `/maker.html?${q.toString()}`;
}
