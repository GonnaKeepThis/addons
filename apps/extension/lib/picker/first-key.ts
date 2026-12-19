import type { SiteModule } from "../sites";

/**
 * Firefox on a Mac, when the picker shortcut uses Option (it is Control+Shift+K
 * by default there, which Firefox hears): Option+letter types a character in
 * a page's text box, and the browser never hears it, unless a script of ours
 * already runs in that page (lib/shortcut-keys.ts). The first time the picker
 * is opened there by right-click, it says so once, and where the site can be
 * turned on, offers that: the shortcut then works from the first press.
 */
/** Per site, "the note was said here" (one key each, so no write ever reads another's). */
export const KEY_NOTE_PREFIX = "gonnakeepthis:key-note:";

export interface FirstKeyNote {
  text: string;
  /** The site to turn on, when there is one for this page. */
  site?: Pick<SiteModule, "id" | "name">;
}

/** Whether a manifest match pattern ("https://discord.com/*", "*://*.x.com/*") covers the page. */
export function matchesPattern(pattern: string, url: string): boolean {
  const m = /^(\*|https?):\/\/(\*|\*\.[^/]+|[^/*]+)(\/.*)$/.exec(pattern);
  let page: URL;
  try {
    page = new URL(url);
  } catch {
    return false;
  }
  if (!m) return false;
  const [, scheme, host, path] = m as unknown as [string, string, string, string];
  if (scheme !== "*" && `${scheme}:` !== page.protocol) return false;
  if (scheme === "*" && !/^https?:$/.test(page.protocol)) return false;
  if (host !== "*") {
    if (host.startsWith("*.")) {
      const base = host.slice(2);
      if (page.hostname !== base && !page.hostname.endsWith(`.${base}`)) return false;
    } else if (page.hostname !== host) return false;
  }
  const rest = new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return rest.test(page.pathname + page.search);
}

/** The site scripts that hear the shortcuts in a page (the video script does not). */
export const HEARS_KEYS = new Set(["/content-scripts/sites.js", "/content-scripts/composer.js", "/content-scripts/bluesky.js"]);

export function firstKeyNote(url: string, sites: readonly SiteModule[], keys = "The shortcut"): FirstKeyNote {
  const site = sites.find((s) => HEARS_KEYS.has(s.script) && s.matches.some((p) => matchesPattern(p, url)));
  if (site)
    return {
      text: `${keys} works on this page now. Turn ${site.name} on in Sites and it works from the first press, every time.`,
      site: { id: site.id, name: site.name },
    };
  return { text: `${keys} works on this page now, until it reloads. Firefox on a Mac hears it in a page only after one right-click.` };
}
