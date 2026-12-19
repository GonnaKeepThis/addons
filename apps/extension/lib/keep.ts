import type { CaptureContext, CaptureSource, StorageProvider } from "@gonnakeepthis/core";
import { placeLabel } from "@gonnakeepthis/adapter-web";
import type { SaveResponse } from "./messages";
import { downloadMedia, downloadOriginal, saveFile as save } from "./save";

/**
 * "Keep this" in the right-click menu of any picture or video on any page.
 *
 * Clicking a menu item grants activeTab, so the worker can inject a small
 * script into that tab (keep.content.ts) and nothing needs a standing
 * permission for every site. The script tells the worker what is around the
 * picture (through the site's adapter when there is one, the generic one
 * otherwise) and shows the result in the page. The worker downloads the file
 * itself; when the site refuses that, the page fetches it with its own
 * cookies; when that fails too, the next click asks for access to the media
 * host.
 */

export const KEEP_MENU = "gonnakeepthis-keep";
export const KEEP_LINK_MENU = "gonnakeepthis-keep-link";
/** The second line on a picture: kept, and marked not for AI in the same click. */
export const KEEP_NOT_AI_MENU = "gonnakeepthis-keep-not-for-ai";

/** Every menu line that keeps something. */
export const isKeepMenu = (id: string | number) => id === KEEP_MENU || id === KEEP_LINK_MENU || id === KEEP_NOT_AI_MENU;
export const KEEP_SCRIPT = "/content-scripts/keep.js";

const MEDIA_EXTENSIONS = ["gif", "png", "jpg", "jpeg", "webp", "avif", "mp4", "webm"];
/** Links straight to a media file, with or without a query string. */
export const LINK_PATTERNS = MEDIA_EXTENSIONS.flatMap((ext) => [`*://*/*.${ext}`, `*://*/*.${ext}?*`]);
const PAGES = ["http://*/*", "https://*/*"];

/** Bytes fetched by the page travel as a data URL (extension messages carry JSON), so they are capped lower. */
export const MAX_PAGE_BYTES = 32 * 1024 * 1024;

/** Worker to keep script. */
export type KeepMessage =
  | { type: "gonnakeepthis/keep-describe"; srcUrl: string; pageUrl: string }
  | { type: "gonnakeepthis/keep-bytes"; url: string; max: number }
  | { type: "gonnakeepthis/keep-toast"; toast: KeepToast };

export type KeepToast =
  | { kind: "busy" }
  | { kind: "saved" | "duplicate"; id?: string; newContext?: boolean; hint?: string; places?: string; silent?: boolean; notForAi?: boolean }
  | { kind: "error"; message: string };

export type DescribeReply = { ok: true; source: CaptureSource; context: CaptureContext; files?: string[] } | { ok: false; error: string };
export type BytesReply = { ok: true; dataUrl: string } | { ok: false; error: string };

export interface MenuClick {
  menuItemId: string | number;
  srcUrl?: string;
  linkUrl?: string;
  pageUrl?: string;
  frameUrl?: string;
  frameId?: number;
  mediaType?: string;
}

interface Tab {
  id?: number;
  url?: string;
}

interface Menus {
  removeAll(): Promise<void>;
  create(props: {
    id: string;
    title: string;
    contexts: string[];
    documentUrlPatterns?: string[];
    targetUrlPatterns?: string[];
  }): unknown;
}

export interface KeepApi {
  scripting?: { executeScript(options: { target: { tabId: number; frameIds?: number[] }; files: string[] }): Promise<unknown> };
  tabs: {
    executeScript?(tabId: number, details: { file: string; frameId?: number }): Promise<unknown>;
    sendMessage(tabId: number, message: KeepMessage, options?: { frameId?: number }): Promise<unknown>;
  };
  permissions: {
    contains(p: { origins: string[] }): Promise<boolean>;
    request(p: { origins: string[] }): Promise<boolean>;
  };
}

export interface KeepDeps {
  api: KeepApi;
  storage: StorageProvider;
  fetchFn?: typeof fetch;
  /** After a new item is stored: thumbnails, variants, auto-tagging. */
  onSaved?: (id: string) => void;
  /** A one-time tip for the toast after a new keep (lib/hints.ts). */
  firstHint?: () => Promise<string | undefined>;
  /** Where a new keep is and will be, said plainly (background's placesLine). */
  places?: () => Promise<string | undefined>;
}

/**
 * `notForAiOn`: the pages where a keep would be read by an AI somewhere else
 * (the sources switched on, while such an AI is connected). Only there does
 * the second line show: elsewhere it would choose nothing, and a second line
 * moves "Keep this" one level down in the browser's menu.
 */
export async function registerKeepMenus(menus: Menus, notForAiOn: readonly string[] = []): Promise<void> {
  // Recreated on every start: Firefox forgets menus with the background page,
  // and removing first keeps Chrome from complaining about duplicate ids.
  await menus.removeAll();
  menus.create({ id: KEEP_MENU, title: "Keep this", contexts: ["image", "video"], documentUrlPatterns: PAGES });
  if (notForAiOn.length) menus.create({ id: KEEP_NOT_AI_MENU, title: "Keep this, not for AI", contexts: ["image", "video"], documentUrlPatterns: [...notForAiOn] });
  menus.create({
    id: KEEP_LINK_MENU,
    title: "Keep the linked picture",
    contexts: ["link"],
    documentUrlPatterns: PAGES,
    targetUrlPatterns: LINK_PATTERNS,
  });
}

/** Media hosts the last click could not download from; the next click on them asks for access first. */
const needsAccess = new Set<string>();

const originPattern = (url: string) => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? `${u.origin}/*` : undefined;
  } catch {
    return undefined;
  }
};

const mediaUrlOf = (info: MenuClick) => (info.menuItemId === KEEP_LINK_MENU ? info.linkUrl : info.srcUrl);

/**
 * Starts the permission prompt when the previous click on this host was
 * refused. Must run before anything is awaited in the click handler: a
 * permission request needs the click's user gesture.
 */
export function requestAccessIfNeeded(api: KeepApi, info: MenuClick): Promise<boolean> | undefined {
  const pattern = originPattern(mediaUrlOf(info) ?? "");
  if (!pattern || !needsAccess.has(pattern)) return undefined;
  needsAccess.delete(pattern);
  return api.permissions.request({ origins: [pattern] }).catch(() => false);
}

async function inject(api: KeepApi, tabId: number, frameId: number) {
  if (api.scripting) await api.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: [KEEP_SCRIPT] });
  else if (api.tabs.executeScript) await api.tabs.executeScript(tabId, { file: KEEP_SCRIPT, frameId });
  else throw new Error("no script injection API");
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

/** Context from the click alone, for pages scripts cannot run in. */
function bareDescription(mediaUrl: string, pageUrl: string): { source: CaptureSource; context: CaptureContext } {
  const community = placeLabel(pageUrl);
  return {
    source: { site: "web", permalink: pageUrl, originalMediaUrl: mediaUrl, ...(community ? { community } : {}), nsfw: false },
    context: { replies: [] },
  };
}

export type KeepOutcome = SaveResponse | { ok: false; error: string; askAccess?: boolean };

/** Handles one click on a Keep menu item. */
export async function keepFromMenu(info: MenuClick, tab: Tab | undefined, deps: KeepDeps, access?: Promise<boolean>): Promise<KeepOutcome> {
  const { api } = deps;
  await access;
  const mediaUrl = mediaUrlOf(info);
  const pageUrl = info.frameUrl ?? info.pageUrl ?? tab?.url;
  const tabId = tab?.id;
  if (!mediaUrl || !pageUrl || tabId === undefined) return { ok: false, error: "nothing to keep here" };
  const frameId = info.frameId ?? 0;
  const notForAi = info.menuItemId === KEEP_NOT_AI_MENU;

  let page = true;
  try {
    await inject(api, tabId, frameId);
  } catch {
    page = false;
  }
  const send = <T>(message: KeepMessage) => api.tabs.sendMessage(tabId, message, { frameId }) as Promise<T>;
  const toast = (t: KeepToast) => (page ? send({ type: "gonnakeepthis/keep-toast", toast: t }).catch(() => undefined) : undefined);

  const outcome = await (async (): Promise<KeepOutcome> => {
    let described: { source: CaptureSource; context: CaptureContext; files?: string[] } = bareDescription(mediaUrl, pageUrl);
    if (page) {
      void toast({ kind: "busy" });
      const reply = await send<DescribeReply>({ type: "gonnakeepthis/keep-describe", srcUrl: mediaUrl, pageUrl }).catch(() => undefined);
      if (reply?.ok) described = { source: reply.source, context: reply.context, ...(reply.files ? { files: reply.files } : {}) };
    }
    const { source, context, files } = described;
    let noSound = false;
    const saveFile = (file: Blob, from: CaptureSource, around: CaptureContext, storage: StorageProvider) => save(file, from, around, storage, { ...(notForAi ? { notForAi: true } : {}), ...(noSound ? { noSound: true } : {}) });
    // A streamed video the site's adapter could not name a file for (a Reddit video it can).
    if (source.originalMediaUrl.startsWith("blob:") && info.mediaType === "video") {
      return { ok: false, error: "this video is streamed in pieces, so there is no file to keep" };
    }
    const fromPage = async (url: string) => {
      if (!page) return undefined;
      const reply = await send<BytesReply>({ type: "gonnakeepthis/keep-bytes", url, max: MAX_PAGE_BYTES }).catch(() => undefined);
      if (!reply?.ok) return undefined;
      return (await (deps.fetchFn ?? fetch)(reply.dataUrl)).blob();
    };

    // data: and blob: pictures live in the page; the page is the place to keep them from.
    if (!/^https?:/.test(source.originalMediaUrl)) {
      const file = await fromPage(source.originalMediaUrl);
      if (!file) return { ok: false, error: "could not read this picture from the page" };
      return saveFile(file, { ...source, originalMediaUrl: pageUrl }, context, deps.storage);
    }
    const download = await downloadOriginal(source.originalMediaUrl, deps.fetchFn, files);
    if (download.ok && download.noSound) noSound = true;
    if (download.ok) return saveFile(download.file, source, context, deps.storage);
    // The adapter's guess at a bigger original can be wrong; the clicked file still exists.
    if (!download.blocked && source.originalMediaUrl !== mediaUrl && /^https?:/.test(mediaUrl)) {
      const clicked = await downloadMedia(mediaUrl, deps.fetchFn);
      if (clicked.ok) return saveFile(clicked.file, { ...source, originalMediaUrl: mediaUrl }, context, deps.storage);
    }
    if (!download.blocked) return { ok: false, error: download.error };
    const file = await fromPage(source.originalMediaUrl);
    if (file) return saveFile(file, source, context, deps.storage);

    const pattern = originPattern(source.originalMediaUrl);
    if (pattern && !(await api.permissions.contains({ origins: [pattern] }).catch(() => false))) {
      needsAccess.add(pattern);
      return { ok: false, error: `${hostOf(source.originalMediaUrl)} does not let GonnaKeepThis download it. Choose Keep this again to allow it.`, askAccess: true };
    }
    return { ok: false, error: download.error };
  })();

  if (outcome.ok) {
    if (outcome.status === "saved") deps.onSaved?.(outcome.id);
    const hint = outcome.status === "saved" ? await deps.firstHint?.().catch(() => undefined) : undefined;
    const places = outcome.status === "saved" && !hint ? await deps.places?.().catch(() => undefined) : undefined;
    await toast(
      outcome.status === "saved"
        ? { kind: "saved", id: outcome.id, ...(hint ? { hint } : {}), ...(places ? { places } : {}), ...(outcome.silent ? { silent: true } : {}), ...(notForAi ? { notForAi } : {}) }
        : { kind: "duplicate", id: outcome.id, ...(outcome.newContext ? { newContext: true } : {}), ...(notForAi ? { notForAi } : {}) },
    );
  } else {
    await toast({ kind: "error", message: outcome.error });
  }
  return outcome;
}

/** For tests. */
export const resetKeepState = () => needsAccess.clear();
