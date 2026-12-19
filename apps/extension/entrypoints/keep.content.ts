import { blueskyAdapter } from "@gonnakeepthis/adapter-bluesky";
import { discordAdapter } from "@gonnakeepthis/adapter-discord";
import { redditAdapter } from "@gonnakeepthis/adapter-reddit";
import { xAdapter } from "@gonnakeepthis/adapter-x";
import { describe, findMediaElement } from "@gonnakeepthis/adapter-web";
import type { SiteAdapter } from "@gonnakeepthis/core";
import type { BytesReply, DescribeReply, KeepMessage } from "@/lib/keep";
import { showKeepToast } from "@/lib/keep-toast";
import { pacedRedditFetch } from "@/lib/reddit-pace-page";
import { OPEN_ITEM_MESSAGE } from "@/lib/maker-messages";

/** Sites whose adapter knows more than the page title (the thread, the replies). */
const ADAPTERS: Array<{ host: RegExp; adapter: SiteAdapter }> = [
  { host: /(^|\.)reddit\.com$/, adapter: redditAdapter },
  { host: /^bsky\.app$/, adapter: blueskyAdapter },
  { host: /^discord\.com$/, adapter: discordAdapter },
  { host: /^(?:x|twitter)\.com$/, adapter: xAdapter },
];

declare global {
  // One listener per frame, however many times the menu is used.
  var __gonnakeepthisKeep: boolean | undefined;
}

async function describeAt(srcUrl: string, pageUrl: string): Promise<DescribeReply> {
  try {
    const element = findMediaElement(document, srcUrl);
    const adapter = ADAPTERS.find((a) => a.host.test(location.hostname))?.adapter;
    const candidate = element && adapter?.candidateFor(element);
    if (adapter && candidate) {
      try {
        return { ok: true, ...(await adapter.resolve(candidate, { fetch: pacedRedditFetch() })) };
      } catch (error) {
        console.info("GonnaKeepThis: site adapter could not resolve, using the page", error);
      }
    }
    return { ok: true, ...describe(document, { pageUrl, srcUrl, element }) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** The page's own fetch: same-origin cookies and blob: URLs work here when they do not in the worker. */
async function bytes(url: string, max: number): Promise<BytesReply> {
  try {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const blob = await response.blob();
    if (blob.size > max) return { ok: false, error: "too big to pass from the page" };
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error ?? new Error("read failed"));
      reader.readAsDataURL(blob);
    });
    return { ok: true, dataUrl };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Injected into the clicked frame by the worker when "Keep this" is chosen
 * (activeTab); see lib/keep.ts. It answers the worker's questions and shows
 * the result in the page.
 */
export default defineContentScript({
  registration: "runtime",
  main() {
    if (globalThis.__gonnakeepthisKeep) return;
    globalThis.__gonnakeepthisKeep = true;
    browser.runtime.onMessage.addListener((message: KeepMessage) => {
      switch (message?.type) {
        case "gonnakeepthis/keep-describe":
          return describeAt(message.srcUrl, message.pageUrl);
        case "gonnakeepthis/keep-bytes":
          return bytes(message.url, message.max);
        case "gonnakeepthis/keep-toast":
          showKeepToast(message.toast, document, (id) => void browser.runtime.sendMessage({ type: OPEN_ITEM_MESSAGE, id }).catch(() => undefined));
          return Promise.resolve(true);
        default:
          return undefined;
      }
    });
  },
});
