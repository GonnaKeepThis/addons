import { TERMS } from "../../ui/copy";
import { KEEP_FOCUSED_COMMAND, OVERLAY_KEY, OVERLAY_SITES, type OverlaySettings, parseOverlay, siteName, TOGGLE_OVERLAY_COMMAND } from "../overlay-settings";
import type { Platform } from "../platform";
import { activeSites, SITES_KEY } from "../sites";
import { defineFeature } from "./define";
import type { StoredSetting, Values } from "./stored";

/** What this device has for the Keep buttons (lib/overlay-settings.ts). */
export interface ButtonsHere {
  settings: OverlaySettings;
  /** Sites showing buttons here: Reddit, and the opt-in ones this device allowed. */
  sites: string[];
  /** The toggle and keyboard-keep shortcuts; "" when unset. */
  toggleKey: string;
  keepKey: string;
}

/** The switches as setting ids: overlay.enabled (stored only when off) and overlay.hidden.<site>. */
const overlayStored = (): StoredSetting => ({
  key: OVERLAY_KEY,
  project(raw) {
    const o = parseOverlay(raw);
    const values: Values = Object.fromEntries(o.hiddenOn.map((s) => [`overlay.hidden.${s}`, true]));
    if (!o.enabled) values["overlay.enabled"] = false;
    return { values };
  },
  owns: (id) => id === "overlay.enabled" || id.startsWith("overlay.hidden."),
  apply(raw, changes) {
    const o = parseOverlay(raw);
    const hidden = new Set(o.hiddenOn);
    for (const [id, v] of Object.entries(changes)) {
      if (id === "overlay.enabled") o.enabled = v !== false;
      else if (v === true) hidden.add(id.slice("overlay.hidden.".length));
      else hidden.delete(id.slice("overlay.hidden.".length));
    }
    return { enabled: o.enabled, hiddenOn: [...hidden] };
  },
});

export const buttonsFeature = defineFeature<ButtonsHere>({
  id: "buttons",
  title: TERMS.buttons,
  icon: "star",
  section: "buttons",
  stores: [
    {
      key: OVERLAY_KEY,
      settings: [
        { id: "overlay.enabled", sync: "all-devices" },
        { id: "overlay.hidden.*", sync: "all-devices" },
      ],
      stored: overlayStored,
    },
  ],
  // Turning a site on or off changes which switches there are.
  watches: [SITES_KEY],
  async here(p: Platform) {
    const [got, active, commands] = await Promise.all([
      p.storage.get(OVERLAY_KEY),
      activeSites({ storage: { local: p.storage }, permissions: { contains: (q) => p.permissions.has(q) } }).catch(() => []),
      p.commands.all().catch(() => []),
    ]);
    const key = (name: string) => commands.find((c) => c.name === name)?.shortcut ?? "";
    return {
      settings: parseOverlay(got[OVERLAY_KEY]),
      sites: ["reddit", ...active.filter((s) => OVERLAY_SITES.some((o) => o.id === s.id)).map((s) => s.id)],
      toggleKey: key(TOGGLE_OVERLAY_COMMAND),
      keepKey: key(KEEP_FOCUSED_COMMAND),
    };
  },
  // Reddit always runs; other sites are the Sites feature's to allow.
  requires: () => [],
  readiness(h) {
    if (!h.settings.enabled) return { state: "off", line: "Off" };
    const hidden = h.sites.filter((s) => h.settings.hiddenOn.includes(s));
    if (hidden.length === h.sites.length) return { state: "off", line: "Off on every site" };
    return { state: "ready", line: hidden.length ? `On, not on ${hidden.map(siteName).join(", ")}` : "On" };
  },
  leaves: () => ({ text: "everything. The buttons only show on the pages you open; pointing at a picture sends nothing." }),
  syncRows: (h) => [
    { ids: ["overlay.enabled"], label: "Show Keep buttons", note: "The shortcut stays on each device" },
    ...OVERLAY_SITES.filter((s) => h.sites.includes(s.id)).map((s) => ({ ids: [`overlay.hidden.${s.id}`], label: `On ${s.name}` })),
  ],
  commands: [{ id: "buttons", group: "Settings", icon: "bolt", label: "Keep buttons on sites", keywords: "hide overlay show", run: (p) => p.pages.open("/options.html#buttons") }],
  e2e: ["buttons", "keep", "hover"],
});
