import type { Composer, ComposerSite } from "@gonnakeepthis/core";
import type { SaveRequest } from "./messages";

/**
 * The welcome page's try-out: a drawn picture to keep for real, and a reply
 * box on the page where the picker opens and Enter sends, as on any site.
 * The picture ships with the add-on (public/welcome), so trying it asks no
 * site for anything.
 */

export const SAMPLE_PATH = "/welcome/suspicious.png";
export const SAMPLE_TITLE = "When the build passes on the first try";
/** The comment the reply box answers: what the picker learns this picture is for. */
export const SAMPLE_COMMENT = "pushed straight to prod, skipped the tests, feeling great";
/** What the picture says: kept as its alt text, so the picker finds it by its words at once. */
export const SAMPLE_TEXT = "Suspicious.";

/** The worker asks an extension page of ours to open its own picker: no script can be injected there. */
export const PAGE_PICKER_MESSAGE = "gonnakeepthis/page-picker";
export interface PagePickerMessage {
  type: typeof PAGE_PICKER_MESSAGE;
  tabId: number;
}

/** The keep the welcome page's Keep button asks for: the drawn picture, with the pretend post around it. */
export function sampleKeep(bytes: string, pageUrl: string, mediaUrl: string): SaveRequest {
  return {
    type: "gonnakeepthis/save",
    source: { site: "web", permalink: pageUrl, originalMediaUrl: mediaUrl, community: "GonnaKeepThis", nsfw: false },
    context: { postTitle: SAMPLE_TITLE, mediaText: SAMPLE_TEXT, replies: [] },
    seenUrl: mediaUrl,
    bytes,
    // A drawing of the add-on's own: no AI needs to read it.
    notForAi: true,
  };
}

/** The sample, kept on an earlier visit: known by what it was kept with, since the add-on's own address changes per install. */
export const isSample = (c: { source: { community?: string }; context: { postTitle?: string; mediaText?: string } }): boolean =>
  c.source.community === "GonnaKeepThis" && c.context.postTitle === SAMPLE_TITLE && c.context.mediaText === SAMPLE_TEXT;

/**
 * The reply box on the welcome page as a site the picker knows: it is always
 * the box (the only one on the page), and it takes any picture.
 */
export function welcomeSite(box: () => HTMLElement | null, took: (file: Blob) => void, ready: () => boolean): ComposerSite {
  return {
    site: "welcome",
    // Before the keep the box is not open yet: the picker then behaves as on a page with no box.
    findComposer(): Composer | undefined {
      const el = box();
      return el && ready() ? { element: el, anchor: el, insertable: true, replyTo: SAMPLE_COMMENT } : undefined;
    },
    async insertIntoComposer(file) {
      took(file);
      return { status: "inserted", confirmed: true };
    },
  };
}
