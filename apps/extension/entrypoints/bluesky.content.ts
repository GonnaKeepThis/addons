import { answerHere } from "@/lib/script-here";
import { blueskyAdapter } from "@gonnakeepthis/adapter-bluesky";
import { mountOverlay } from "@/lib/overlay";
import { installShortcutFallback } from "@/lib/shortcut-keys";

/** Registered at runtime, only once the user turns Bluesky on (lib/sites.ts). */
export default defineContentScript({
  registration: "runtime",
  matches: ["https://bsky.app/*"],
  main(ctx) {
    ctx.onInvalidated(answerHere(browser.runtime as never, "/content-scripts/bluesky.js"));
    // Follows the Keep-button switches (lib/overlay-settings.ts) live; an extension update takes them away.
    ctx.onInvalidated(mountOverlay(blueskyAdapter, "bluesky", browser as never));
    // Firefox misses its own shortcuts inside text boxes on a Mac (lib/shortcut-keys.ts).
    if (import.meta.env.FIREFOX) installShortcutFallback(browser as never);
  },
});
