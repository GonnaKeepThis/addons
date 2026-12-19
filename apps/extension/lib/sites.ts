import { type KeyValueStore, updateValue } from "./platform";
import { OPTIONAL_SITES, SHOWN_SITES, type SiteModule } from "./site-list";

/** The site list itself has no browser in it, so tools and the store texts read it too. */
export { OPTIONAL_SITES, SENDING_CHECKED, SHOWN_SITES, storeSites, type SiteModule } from "./site-list";

/** Sites with Keep buttons (the rest only host the picker). */
export const KEEP_SITES = SHOWN_SITES.filter((s) => (s.kind ?? "keep") === "keep");

export const SITES_KEY = "gonnakeepthis:sites";

interface SitesApi {
  storage: { local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> } & Pick<KeyValueStore, "update"> };
  permissions: { contains(p: { origins: string[] }): Promise<boolean> };
  scripting?: {
    getRegisteredContentScripts(filter?: { ids?: string[] }): Promise<Array<{ id: string }>>;
    registerContentScripts(scripts: Array<Record<string, unknown>>): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
  };
  /** Firefox MV2: registrations live as long as the background page, which keeps the handles. */
  contentScripts?: { register(options: Record<string, unknown>): Promise<{ unregister(): Promise<void> | void }> };
}

export async function enabledSites(api: SitesApi): Promise<string[]> {
  const value = (await api.storage.local.get(SITES_KEY))[SITES_KEY];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export async function setSiteEnabled(api: SitesApi, id: string, on: boolean): Promise<void> {
  await updateValue(
    SITES_KEY,
    (value) => {
      const current = new Set(Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
      if (on) current.add(id);
      else current.delete(id);
      return [...current];
    },
    api.storage.local,
  );
}

/** The sites whose scripts should run now. */
export async function activeSites(api: SitesApi): Promise<SiteModule[]> {
  const on = new Set(await enabledSites(api));
  const out: SiteModule[] = [];
  for (const site of SHOWN_SITES) if (on.has(site.id) && (await api.permissions.contains({ origins: site.origins }))) out.push(site);
  return out;
}

const handles = new Map<string, { unregister(): Promise<void> | void }>();
const scriptId = (site: SiteModule) => `site-${site.id}`;

/** Makes the registered content scripts match the active sites. Safe to call any number of times. */
export async function syncSiteScripts(api: SitesApi): Promise<string[]> {
  const active = await activeSites(api);
  const want = new Set(active.map(scriptId));
  if (api.scripting) {
    const ids = OPTIONAL_SITES.map(scriptId);
    const have = new Set((await api.scripting.getRegisteredContentScripts({ ids })).map((s) => s.id));
    const stale = [...have].filter((id) => !want.has(id));
    if (stale.length) await api.scripting.unregisterContentScripts({ ids: stale });
    const add = active.filter((s) => !have.has(scriptId(s)));
    if (add.length) {
      await api.scripting.registerContentScripts(
        add.map((s) => ({ id: scriptId(s), matches: s.matches, js: [s.script], runAt: "document_idle", persistAcrossSessions: true })),
      );
    }
  } else if (api.contentScripts) {
    for (const [id, handle] of handles) {
      if (want.has(id)) continue;
      await handle.unregister();
      handles.delete(id);
    }
    for (const s of active) {
      if (handles.has(scriptId(s))) continue;
      handles.set(scriptId(s), await api.contentScripts.register({ matches: s.matches, js: [{ file: s.script }], runAt: "document_idle" }));
    }
  }
  return active.map((s) => s.id);
}
