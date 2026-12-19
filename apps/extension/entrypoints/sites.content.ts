import { answerHere } from "@/lib/script-here";
import { whatsappKeep } from "@gonnakeepthis/adapter-chat";
import { discordAdapter } from "@gonnakeepthis/adapter-discord";
import { xAdapter } from "@gonnakeepthis/adapter-x";
import type { SiteAdapter } from "@gonnakeepthis/core";
import { mountOverlay } from "@/lib/overlay";
import { installShortcutFallback } from "@/lib/shortcut-keys";

/** The sites with Keep buttons that share this script, by host. */
const SITES: Array<{ host: RegExp; adapter: SiteAdapter }> = [
  { host: /^discord\.com$/, adapter: discordAdapter },
  { host: /^(?:x|twitter)\.com$/, adapter: xAdapter },
  { host: /^web\.whatsapp\.com$/, adapter: whatsappKeep },
];

/**
 * Registered at runtime, only on the sites the user turned on (lib/sites.ts):
 * the Keep button over their pictures, following the switches live.
 */
export default defineContentScript({
  registration: "runtime",
  matches: ["https://discord.com/*", "https://x.com/*", "https://twitter.com/*", "https://web.whatsapp.com/*"],
  main(ctx) {
    ctx.onInvalidated(answerHere(browser.runtime as never, "/content-scripts/sites.js"));
    const site = SITES.find((s) => s.host.test(location.hostname));
    if (site) ctx.onInvalidated(mountOverlay(site.adapter, site.adapter.site, browser as never));
    // Firefox misses its own shortcuts inside text boxes on a Mac (lib/shortcut-keys.ts).
    if (import.meta.env.FIREFOX) installShortcutFallback(browser as never);
  },
});
