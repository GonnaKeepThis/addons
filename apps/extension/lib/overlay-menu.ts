import { changeOverlay, loadOverlay, OVERLAY_SITES, type OverlaySettings, withSite } from "./overlay-settings";

/**
 * The Keep-button switches in the toolbar button's right-click menu: one for
 * everywhere, one per site that shows buttons. The quickest way back after
 * hiding them, since the button that offered "hide" is gone by then.
 */

export const OVERLAY_MENU_ALL = "gonnakeepthis-overlay-all";
const SITE_PREFIX = "gonnakeepthis-overlay-site-";

interface Menus {
  create(props: Record<string, unknown>): unknown;
  remove(id: string): Promise<void> | void;
}

interface Api {
  storage: { local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> } };
}

/** `action` in MV3, `browser_action` in Firefox's MV2. */
export const toolbarContext = (manifestVersion: number) => (manifestVersion >= 3 ? "action" : "browser_action");

export interface OverlayMenuItem {
  id: string;
  title: string;
  checked: boolean;
  enabled: boolean;
}

/** The items for the current settings and the sites the user has turned on. */
export function overlayMenuItems(settings: OverlaySettings, sites: readonly string[]): OverlayMenuItem[] {
  return [
    { id: OVERLAY_MENU_ALL, title: "Show Keep buttons over pictures", checked: settings.enabled, enabled: true },
    ...OVERLAY_SITES.filter((s) => sites.includes(s.id)).map((s) => ({
      id: SITE_PREFIX + s.id,
      title: `Show them on ${s.name}`,
      checked: !settings.hiddenOn.includes(s.id),
      enabled: settings.enabled,
    })),
  ];
}

const ALL_IDS = [OVERLAY_MENU_ALL, ...OVERLAY_SITES.map((s) => SITE_PREFIX + s.id)];
let rendering: Promise<void> = Promise.resolve();

/**
 * Rebuilds the items; call on start and whenever the settings or the
 * turned-on sites change. Runs one at a time, and removes every id it could
 * have made, since a suspended worker forgets what it created.
 */
export function renderOverlayMenu(menus: Menus, context: string, api: Api, sites: () => Promise<readonly string[]>): Promise<void> {
  rendering = rendering
    .catch(() => undefined)
    .then(async () => {
      const items = overlayMenuItems(await loadOverlay(api), await sites());
      for (const id of ALL_IDS) await Promise.resolve(menus.remove(id)).catch(() => undefined);
      for (const item of items) menus.create({ ...item, type: "checkbox", contexts: [context] });
    });
  return rendering;
}

export const isOverlayMenu = (id: string | number) => ALL_IDS.includes(String(id));

/** A click on one of the items. */
export async function onOverlayMenuClick(api: Api, info: { menuItemId: string | number; checked?: boolean }): Promise<void> {
  const id = String(info.menuItemId);
  const on = info.checked === true;
  if (id === OVERLAY_MENU_ALL) await changeOverlay(api, (settings) => ({ ...settings, enabled: on }));
  else if (id.startsWith(SITE_PREFIX)) await changeOverlay(api, (settings) => withSite(settings, id.slice(SITE_PREFIX.length), on));
}
