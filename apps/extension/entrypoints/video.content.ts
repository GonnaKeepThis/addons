import { answerHere } from "@/lib/script-here";
import { OPEN_ITEM_MESSAGE } from "@/lib/maker-messages";
import { OVERLAY_KEY, KEEP_FOCUSED_MESSAGE, overlayShown, parseOverlay } from "@/lib/overlay-settings";
import { SITES_KEY } from "@/lib/sites";
import { keepFrame, mountVideoStickers, openCutStrip, videoHere } from "@/lib/video-page";
import { VIDEO_ACT_MESSAGE, VIDEO_HERE_MESSAGE, type VideoAct } from "@/lib/video-take";

declare global {
  // One copy per page, whether registered for YouTube or injected by the popup or the Keep key.
  var __gonnakeepthisVideo: boolean | undefined;
}

/**
 * Taking from the video playing in a page (lib/video-take.ts). Registered for
 * YouTube once it is on under Sites: then Keep and ✂ GIF sit on its players.
 * Anywhere else (or before that), the popup or the Keep key injects it into
 * the one tab (activeTab) and asks for a frame or a cut.
 */
export default defineContentScript({
  registration: "runtime",
  matches: ["https://www.youtube.com/*"],
  main(ctx) {
    ctx.onInvalidated(answerHere(browser.runtime as never, "/content-scripts/video.js"));
    if (globalThis.__gonnakeepthisVideo) return;
    globalThis.__gonnakeepthisVideo = true;
    const send = (m: unknown) => browser.runtime.sendMessage(m);
    const open = (id: string) => void send({ type: OPEN_ITEM_MESSAGE, id }).catch(() => undefined);
    let stickers: ReturnType<typeof mountVideoStickers> | undefined;

    // The stickers: YouTube on under Sites, and the Keep buttons not switched off there.
    const follow = async () => {
      const got = await browser.storage.local.get([SITES_KEY, OVERLAY_KEY]);
      const sites = Array.isArray(got[SITES_KEY]) ? (got[SITES_KEY] as unknown[]) : [];
      const want = location.hostname === "www.youtube.com" && sites.includes("youtube") && overlayShown(parseOverlay(got[OVERLAY_KEY]), "youtube");
      if (want && !stickers) stickers = mountVideoStickers(send, open);
      else if (!want && stickers) {
        stickers.unmount();
        stickers = undefined;
      }
    };
    void follow();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && (SITES_KEY in changes || OVERLAY_KEY in changes)) void follow();
    };
    browser.storage.onChanged.addListener(onChanged);

    const onMessage = (message: unknown) => {
      const type = (message as { type?: unknown } | null)?.type;
      if (type === VIDEO_HERE_MESSAGE) return Promise.resolve(videoHere());
      if (type === VIDEO_ACT_MESSAGE) {
        const act = (message as { act?: VideoAct }).act;
        if (act === "frame") void keepFrame(send, open, !!stickers);
        else if (act === "cut") openCutStrip(send, !!stickers);
        return Promise.resolve(true);
      }
      // The Keep key over a player keeps its frame.
      if (type === KEEP_FOCUSED_MESSAGE && stickers && document.visibilityState === "visible") {
        const v = stickers.hovered();
        if (!v) return undefined;
        void keepFrame(send, open, true, v);
        return Promise.resolve("keeping");
      }
      return undefined;
    };
    browser.runtime.onMessage.addListener(onMessage);
    ctx.onInvalidated(() => {
      stickers?.unmount();
      browser.storage.onChanged.removeListener(onChanged);
      browser.runtime.onMessage.removeListener(onMessage);
      globalThis.__gonnakeepthisVideo = undefined;
    });
  },
});
