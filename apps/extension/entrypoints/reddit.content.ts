import { answerHere } from "@/lib/script-here";
import { REDDIT_MATCHES, REDDIT_SCRIPT } from "@/lib/reddit-script";
import { redditAdapter } from "@gonnakeepthis/adapter-reddit";
import { mountGifSticker } from "@/lib/gif-sticker";
import { mountOverlay } from "@/lib/overlay";
import { OVERLAY_KEY, overlayShown, parseOverlay } from "@/lib/overlay-settings";
import { installShortcutFallback } from "@/lib/shortcut-keys";
import { mountSeenWatch } from "@/lib/seen/watch";
import { mountThreadMap } from "@/lib/thread-map";

export default defineContentScript({
  matches: [...REDDIT_MATCHES],
  main(ctx) {
    ctx.onInvalidated(answerHere(browser.runtime as never, REDDIT_SCRIPT));
    // Follows the Keep-button switches (lib/overlay-settings.ts) live.
    const unmountOverlay = mountOverlay(redditAdapter, "reddit", browser as never);
    // The GIF sticker on videos follows the same switch.
    let unmount: (() => void) | undefined;
    const follow = (raw: unknown) => {
      const shown = overlayShown(parseOverlay(raw), "reddit");
      if (shown && !unmount) unmount = mountGifSticker((m) => browser.runtime.sendMessage(m));
      else if (!shown && unmount) {
        unmount();
        unmount = undefined;
      }
    };
    void browser.storage.local.get(OVERLAY_KEY).then((v) => follow(v[OVERLAY_KEY]));
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && OVERLAY_KEY in changes) follow(changes[OVERLAY_KEY]!.newValue);
    });
    // The thread map: off until asked for, then it follows its own switch (lib/thread-map.ts).
    const unmountMap = mountThreadMap(browser as never);
    // Seen lately: off until its switch is on, then it notes the reactions scrolled past (lib/seen/watch.ts).
    const unmountSeen = mountSeenWatch(browser as never);
    // An extension update or reload leaves this copy behind in open tabs: take its buttons away.
    ctx.onInvalidated(() => {
      unmountOverlay();
      unmountMap();
      unmountSeen();
      unmount?.();
      unmount = undefined;
    });
    // Firefox misses its own shortcuts inside text boxes on a Mac (lib/shortcut-keys.ts).
    if (import.meta.env.FIREFOX) installShortcutFallback(browser as never);
  },
});
