import { answerHere } from "@/lib/script-here";
import { installShortcutFallback } from "@/lib/shortcut-keys";

/**
 * Registered at runtime in Firefox, only on the reply-only sites the user
 * turned on (lib/sites.ts, kind "picker"): GitHub, and in store builds the
 * replying sites whose Keep buttons are still being tried. It only hears the picker shortcut, which Firefox misses inside
 * text boxes on a Mac; the picker itself is injected on demand.
 */
export default defineContentScript({
  registration: "runtime",
  matches: ["https://github.com/*"],
  main(ctx) {
    ctx.onInvalidated(answerHere(browser.runtime as never, "/content-scripts/composer.js"));
    if (import.meta.env.FIREFOX) installShortcutFallback(browser as never, window, ["open-picker"]);
  },
});
