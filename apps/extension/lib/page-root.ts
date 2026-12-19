declare const __GK_PAGE_ROOT__: ShadowRootMode | undefined;

/**
 * How the add-on's own things on a web page (Keep buttons, the toast, the
 * thread map, the GIF sticker, the cut strip) hide from the page's scripts.
 * Closed in store builds: a page cannot read which of its pictures are kept,
 * nor press Keep for the person. Open in test builds, where the browser
 * checks (tools/e2e) read and press them from the page, and in a store build
 * made with GONNAKEEPTHIS_OPEN_ROOTS=1 (pnpm store:demo). The build decides
 * (wxt.config.ts); code here keeps its own reference to the root and never
 * asks the host for it.
 */
export const PAGE_ROOT: ShadowRootInit = {
  mode: (() => {
    try {
      return __GK_PAGE_ROOT__ === "closed" ? "closed" : "open";
    } catch {
      return "open";
    }
  })(),
};
