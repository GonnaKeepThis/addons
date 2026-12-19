import { describe, expect, it } from "vitest";
import { isOverlayMenu, OVERLAY_MENU_ALL, onOverlayMenuClick, overlayMenuItems, renderOverlayMenu } from "./overlay-menu";
import { OVERLAY_KEY } from "./overlay-settings";

function fakeApi(initial?: unknown) {
  const store: Record<string, unknown> = initial === undefined ? {} : { [OVERLAY_KEY]: initial };
  return {
    store,
    storage: {
      local: {
        get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
      },
    },
  };
}

describe("overlay menu", () => {
  it("lists the master switch and the turned-on sites", () => {
    const items = overlayMenuItems({ enabled: true, hiddenOn: ["reddit"] }, ["reddit"]);
    expect(items.map((i) => [i.title, i.checked, i.enabled])).toEqual([
      ["Show Keep buttons over pictures", true, true],
      ["Show them on Reddit", false, true],
    ]);
    expect(overlayMenuItems({ enabled: false, hiddenOn: [] }, ["reddit", "bluesky"]).map((i) => i.enabled)).toEqual([true, false, false]);
  });

  it("clicks write the settings", async () => {
    const api = fakeApi();
    await onOverlayMenuClick(api, { menuItemId: OVERLAY_MENU_ALL, checked: false });
    expect(api.store[OVERLAY_KEY]).toEqual({ enabled: false, hiddenOn: [] });
    await onOverlayMenuClick(api, { menuItemId: "gonnakeepthis-overlay-site-reddit", checked: false });
    expect(api.store[OVERLAY_KEY]).toEqual({ enabled: false, hiddenOn: ["reddit"] });
    expect(isOverlayMenu("gonnakeepthis-keep")).toBe(false);
    expect(isOverlayMenu(OVERLAY_MENU_ALL)).toBe(true);
  });

  it("rebuilds without duplicate ids, even when calls overlap", async () => {
    const live = new Map<string, Record<string, unknown>>();
    const menus = {
      create: (p: Record<string, unknown>) => {
        if (live.has(p.id as string)) throw new Error(`duplicate ${String(p.id)}`);
        live.set(p.id as string, p);
      },
      remove: async (id: string) => {
        if (!live.delete(id)) throw new Error("missing");
      },
    };
    const api = fakeApi({ enabled: true, hiddenOn: [] });
    await Promise.all([1, 2, 3].map(() => renderOverlayMenu(menus, "action", api, async () => ["reddit", "bluesky"])));
    expect([...live.keys()]).toHaveLength(3);
    expect(live.get(OVERLAY_MENU_ALL)).toMatchObject({ type: "checkbox", contexts: ["action"], checked: true });
  });
});
