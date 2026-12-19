import type { KeyValueStore } from "./platform";
import { updateIn } from "./platform/exclusive";
import { KEEP_SITES } from "./sites";

/**
 * Whether the floating Keep button shows over pictures. On by default; the
 * user can turn it off everywhere or on single sites, from the button itself
 * (its little x), the toolbar button's right-click menu, a shortcut or the
 * settings page. Saving keeps working without it: right-click "Keep this"
 * does not depend on the overlay.
 *
 * Stored in extension storage, apart from capture records, so it needs no
 * capture schema bump. Every open tab listens for changes, so a switch takes
 * effect without a reload.
 */
export interface OverlaySettings {
  /** The master switch. */
  enabled: boolean;
  /** Site ids (see OVERLAY_SITES) where the button stays hidden even when the master switch is on. */
  hiddenOn: string[];
}

export const OVERLAY_KEY = "gonnakeepthis:overlay";
export const TOGGLE_OVERLAY_COMMAND = "toggle-keep-buttons";
/** Keeps the picture under keyboard focus (or the pointer); sent by the worker to the tab's overlay. */
export const KEEP_FOCUSED_COMMAND = "keep-focused";
export const KEEP_FOCUSED_MESSAGE = "gonnakeepthis/keep-focused";

/** Sites that show the Keep button: Reddit always, the opt-in ones once turned on. */
export const OVERLAY_SITES: readonly { id: string; name: string; matches: readonly string[] }[] = [
  { id: "reddit", name: "Reddit", matches: ["*://*.reddit.com/*"] },
  ...KEEP_SITES.map(({ id, name, matches }) => ({ id, name, matches })),
];

/** Does a host match the host part of a match pattern ("*.reddit.com", "bsky.app")? */
function hostMatches(pattern: string, host: string): boolean {
  const p = pattern.split("://")[1]?.split("/")[0] ?? "";
  if (p.startsWith("*.")) return host === p.slice(2) || host.endsWith(p.slice(1));
  return host === p;
}

/** The overlay site a page belongs to, if any. */
export function siteForUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const host = new URL(url).hostname;
    return OVERLAY_SITES.find((s) => s.matches.some((m) => hostMatches(m, host)))?.id;
  } catch {
    return undefined;
  }
}

export const siteName = (id: string) => OVERLAY_SITES.find((s) => s.id === id)?.name ?? id;

/** Anything unreadable falls back to the defaults: buttons on. */
export function parseOverlay(raw: unknown): OverlaySettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    enabled: typeof o.enabled === "boolean" ? o.enabled : true,
    hiddenOn: Array.isArray(o.hiddenOn) ? o.hiddenOn.filter((v): v is string => typeof v === "string") : [],
  };
}

export const overlayShown = (settings: OverlaySettings, site: string) => settings.enabled && !settings.hiddenOn.includes(site);

/** Turning one site on also turns the master switch on: "show it here" should never leave it hidden. */
export function withSite(settings: OverlaySettings, site: string, shown: boolean): OverlaySettings {
  const hidden = new Set(settings.hiddenOn);
  if (shown) hidden.delete(site);
  else hidden.add(site);
  return { enabled: shown ? true : settings.enabled, hiddenOn: [...hidden] };
}

/**
 * The shortcut. On a site whose buttons are hidden, it brings them back there
 * (turning the master switch on if needed); anywhere else it flips the master
 * switch.
 */
export function toggled(settings: OverlaySettings, site: string | undefined): OverlaySettings {
  if (site && !overlayShown(settings, site)) return withSite(settings, site, true);
  return { ...settings, enabled: !settings.enabled };
}

interface StorageApi {
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; update?: KeyValueStore["update"] };
  };
}
/** Where the setting is kept: the platform's storage (lib/platform), or a browser-shaped api (content scripts, tests). */
type Store = StorageApi | (Pick<KeyValueStore, "get" | "set"> & Partial<Pick<KeyValueStore, "update">>);
const area = (api: Store) => ("storage" in api ? api.storage.local : api);

export async function loadOverlay(api: Store): Promise<OverlaySettings> {
  return parseOverlay((await area(api).get(OVERLAY_KEY))[OVERLAY_KEY]);
}

export async function saveOverlay(api: Store, settings: OverlaySettings): Promise<void> {
  await area(api).set({ [OVERLAY_KEY]: parseOverlay(settings) });
}

/**
 * Changes the setting as it is stored at that moment: the shortcut, the
 * right-click menu, a tab's Turn on and the Control Center can all change
 * it, and none should put back a copy read before another's change.
 */
export async function changeOverlay(api: Store, change: (current: OverlaySettings) => OverlaySettings): Promise<void> {
  await updateIn(area(api), OVERLAY_KEY, (got) => ({ [OVERLAY_KEY]: parseOverlay(change(parseOverlay(got[OVERLAY_KEY]))) }));
}
