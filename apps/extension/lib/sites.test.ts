import { beforeEach, describe, expect, it } from "vitest";
import { OPTIONAL_SITES, setSiteEnabled, SITES_KEY, syncSiteScripts } from "./sites";

function fakeApi(granted: boolean) {
  const store: Record<string, unknown> = {};
  const registered = new Map<string, Record<string, unknown>>();
  const api = {
    granted,
    store,
    registered,
    storage: {
      local: {
        get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
        update: async (keys: string | readonly string[], change: (got: Record<string, unknown>) => Record<string, unknown> | undefined) => {
      const got = Object.fromEntries((typeof keys === "string" ? [keys] : [...keys]).filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
      const writes = change(got);
      if (writes) Object.assign(store, structuredClone(writes));
      return { ...got, ...writes };
    },
      },
    },
    permissions: { contains: async () => api.granted },
    scripting: {
      getRegisteredContentScripts: async ({ ids }: { ids?: string[] } = {}) =>
        [...registered.keys()].filter((id) => !ids || ids.includes(id)).map((id) => ({ id })),
      registerContentScripts: async (scripts: Array<Record<string, unknown>>) => {
        for (const s of scripts) {
          if (registered.has(s.id as string)) throw new Error("duplicate id");
          registered.set(s.id as string, s);
        }
      },
      unregisterContentScripts: async ({ ids }: { ids: string[] }) => void ids.forEach((id) => registered.delete(id)),
    },
  };
  return api;
}

describe("optional sites", () => {
  let api: ReturnType<typeof fakeApi>;
  beforeEach(() => {
    api = fakeApi(true);
  });

  it("registers nothing until the user turns a site on", async () => {
    expect(await syncSiteScripts(api)).toEqual([]);
    expect(api.registered.size).toBe(0);
  });

  it("registers a site's script once, however often it syncs", async () => {
    await setSiteEnabled(api, "bluesky", true);
    expect(await syncSiteScripts(api)).toEqual(["bluesky"]);
    await syncSiteScripts(api);
    expect([...api.registered.values()]).toEqual([
      expect.objectContaining({ id: "site-bluesky", matches: OPTIONAL_SITES[0]!.matches, js: [OPTIONAL_SITES[0]!.script] }),
    ]);
  });

  it("unregisters when the user turns it off or the browser revokes access", async () => {
    await setSiteEnabled(api, "bluesky", true);
    await syncSiteScripts(api);
    api.granted = false;
    expect(await syncSiteScripts(api)).toEqual([]);
    expect(api.registered.size).toBe(0);
    api.granted = true;
    await syncSiteScripts(api);
    await setSiteEnabled(api, "bluesky", false);
    await syncSiteScripts(api);
    expect(api.registered.size).toBe(0);
    expect(api.store[SITES_KEY]).toEqual([]);
  });
});
