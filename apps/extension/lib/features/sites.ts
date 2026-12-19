import { TERMS } from "../../ui/copy";
import type { Platform } from "../platform";
import { activeSites, enabledSites, setSiteEnabled, SHOWN_SITES, SITES_KEY } from "../sites";
import { defineFeature, type Requirement } from "./define";
import { listSetting } from "./stored";

/** What this device has for Sites beyond Reddit (lib/sites.ts). */
export interface SitesHere {
  /** Turned on, here or on another device (settings sync). */
  wanted: string[];
  /** Turned on and allowed by this browser: their scripts run. */
  active: string[];
}

/** lib/sites.ts's api over the platform. */
export const sitesApi = (p: Platform) => ({ storage: { local: p.storage }, permissions: { contains: (q: { origins: string[] }) => p.permissions.has(q) } });

/** A site this build offers; a parked one (lib/parked.ts) is not one, wherever else it is on. */
const siteOf = (id: string) => SHOWN_SITES.find((s) => s.id === id);
/** On on another device, but this browser hasn't given access. */
const notHere = (h: SitesHere) => h.wanted.filter((id) => !h.active.includes(id) && siteOf(id));

/**
 * Turns a site on or off. Call it straight from the click: turning on asks
 * for the site's access before anything else, or the browser refuses.
 */
export function setSite(p: Platform, id: string, on: boolean): Promise<"on" | "off" | "refused"> {
  const site = siteOf(id);
  if (!site) return Promise.reject(new Error(`No site ${id}`));
  const granted = on ? p.permissions.request({ origins: site.origins }) : Promise.resolve(false);
  return (async () => {
    if (on && !(await granted)) return "refused";
    await setSiteEnabled(sitesApi(p), id, on);
    if (!on) await p.permissions.remove({ origins: site.origins });
    return on ? "on" : "off";
  })();
}

export const sitesFeature = defineFeature<SitesHere>({
  id: "sites",
  title: TERMS.sites,
  icon: "globe",
  section: "sites",
  stores: [
    {
      key: SITES_KEY,
      // The wish travels; the browser's own permission still decides whether the site runs (activeSites).
      settings: [{ id: "sites.*", sync: "all-devices" }],
      stored: () => listSetting(SITES_KEY, "sites."),
    },
  ],
  async here(p: Platform) {
    const api = sitesApi(p);
    const [wanted, active] = await Promise.all([enabledSites(api), activeSites(api)]);
    return { wanted, active: active.map((s) => s.id) };
  },
  requires: (h) => {
    const origins = notHere(h).flatMap((id) => siteOf(id)!.origins);
    return origins.length ? [{ kind: "origins", origins }] : [];
  },
  readiness(h) {
    const waiting = notHere(h);
    const names = ["Reddit", ...h.active.map((id) => siteOf(id)?.name ?? id)];
    if (waiting.length) {
      const missing: Requirement[] = [{ kind: "origins", origins: waiting.flatMap((id) => siteOf(id)!.origins) }];
      return { state: "needs-you", line: `${waiting.map((id) => siteOf(id)!.name).join(", ")} · not allowed here`, missing, why: "on on your other devices, but this device hasn't allowed it yet" };
    }
    // Reddit always runs, so Sites is never off.
    return { state: "ready", line: names.join(", ") };
  },
  leaves: () => ({
    text: SHOWN_SITES.some((s) => s.id === "bluesky")
      ? "nothing. A site you turn on only lets GonnaKeepThis run on its pages; Bluesky threads are read from Bluesky's public API, without your login."
      : "nothing. A site you turn on only lets GonnaKeepThis run on its pages.",
  }),
  syncRows: () => SHOWN_SITES.map((site) => ({ ids: [`sites.${site.id}`], label: site.name, note: "Each browser still asks for its own permission" })),
  commands: [{ id: "sites", group: "Settings", icon: "globe", label: "Sites", keywords: "websites permissions", run: (p) => p.pages.open("/options.html#sites") }],
  e2e: ["bluesky", "chat"],
});
