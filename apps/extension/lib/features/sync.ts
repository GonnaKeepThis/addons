import { extras } from "#gk-extras";
import { TERMS } from "../../ui/copy";
import type { Platform } from "../platform";
import { missingFields, originPattern, RemoteSettings, SETTINGS_KEY, STATUS_KEY, type SyncStatus, targetOf } from "../remote-settings";
import { SETTINGS_SYNC_KEY } from "../settings-sync-key";
import { leavesTo, lineKeys, syncLineView } from "../sync-line";
import { type Capability, defineFeature, type Readiness, worstOf } from "./define";

/**
 * What this device has for Sync. One feature whatever the storage: your own
 * storage or a target the extras add is a mode of it, not a second feature.
 * Storage, Devices and History are areas of its sheet, not capabilities.
 */
export interface SyncHere {
  settings: RemoteSettings;
  status: SyncStatus | undefined;
  /** The browser lets the extension reach the storage (undefined: nothing to reach yet). */
  access: boolean | undefined;
  /** What the extras' line keys held (lib/sync-line.ts lineKeys), for the line and the tile. */
  stored: Readonly<Record<string, unknown>>;
}

const parse = (raw: unknown) => {
  const parsed = RemoteSettings.safeParse(raw ?? {});
  return parsed.success ? parsed.data : RemoteSettings.parse({});
};

/** The sync line's words, as the popup, sidebar and library show them. */
const lineOf = (h: SyncHere) => {
  const v = syncLineView(h.settings, h.status, new Date(), h.stored);
  return `${v.where} · ${v.what}`;
};

const SYNC_CAPABILITIES: readonly Capability<SyncHere>[] = [
  {
    id: "library",
    label: "The same library on every device",
    readiness(h): Readiness {
      const s = h.settings;
      const line = lineOf(h);
      // The extras judge their own targets' needs first (a sign-in, a new address).
      const extra = extras.sync?.readiness?.({ settings: s, status: h.status, stored: h.stored, now: new Date(), access: h.access, line });
      if (extra) return extra;
      if (!s.enabled) return { state: "off", line };
      if (s.encrypt && !s.masterKey) return { state: "needs-you", line, missing: [{ kind: "passphrase" }], why: "this device needs the library's passphrase" };
      const consent = targetOf(s).consent;
      if (h.access === false) return { state: "needs-you", line, missing: [{ kind: "origins", origins: [originPattern(s)], ...(consent ? { consent } : {}) }], why: "this device hasn't allowed reaching the storage yet" };
      // The line says it ("stopped, needs you") and the sheet opens on the card, so no sentence of its own.
      if (h.status?.state === "error" && h.status.older) return { state: "needs-you", line, missing: [] };
      // A failed run is shown in the line ("needs a look"); it is not something missing here.
      return { state: "ready", line };
    },
    leaves(h) {
      const s = h.settings;
      if (!s.enabled) return { text: "your library. Nothing syncs until you turn sync on." };
      const to = leavesTo(s);
      return s.encrypt ? { to, text: "your library, encrypted before it leaves this device." } : { to, text: "your library, not encrypted." };
    },
  },
  {
    id: "settings",
    label: "Your settings on every device",
    readiness: (h) => (h.settings.enabled && h.settings.settingsSync ? { state: "ready", line: "settings too" } : { state: "off", line: "" }),
    leaves: (h) => ({
      to: leavesTo(h.settings),
      text: h.settings.encrypt
        ? "the settings you changed. A key goes only inside the encrypted library, and only when you say so."
        : "the settings you changed. Keys never go, because this library is not encrypted.",
    }),
  },
];

export const syncFeature = defineFeature<SyncHere>({
  id: "sync",
  title: TERMS.sync,
  icon: "cloud",
  section: "sync",
  // How this device syncs is its own business: none of it travels (settings sync carries other features' settings).
  stores: [
    { key: SETTINGS_KEY, sync: "this-device" },
    { key: STATUS_KEY, sync: "this-device" },
    { key: SETTINGS_SYNC_KEY, sync: "this-device" },
  ],
  // The extras' line keys change the line too.
  get watches() {
    return lineKeys();
  },
  async here(p: Platform) {
    const extra = lineKeys();
    const got = await p.storage.get([SETTINGS_KEY, STATUS_KEY, ...extra]);
    const settings = parse(got[SETTINGS_KEY]);
    let access: boolean | undefined;
    if (settings.enabled && !missingFields(settings).length) {
      try {
        access = (await p.permissions.has({ origins: [originPattern(settings)] })) && (await p.permissions.hasDataConsent());
      } catch {
        access = undefined;
      }
    }
    const stored = Object.fromEntries(extra.map((k) => [k, got[k]]));
    return { settings, status: got[STATUS_KEY] as SyncStatus | undefined, access, stored };
  },
  requires(h) {
    const s = h.settings;
    if (!s.enabled) return [];
    let origin: string | undefined;
    try {
      origin = originPattern(s);
    } catch {
      origin = undefined;
    }
    return [
      ...(origin ? [{ kind: "origins" as const, origins: [origin] }] : []),
      ...(s.encrypt ? [{ kind: "passphrase" as const }] : []),
      ...(targetOf(s).requires?.(s) ?? []),
    ];
  },
  capabilities: SYNC_CAPABILITIES,
  readiness(h) {
    // The tile says what the sync line says; settings sync rides along.
    const r = worstOf(SYNC_CAPABILITIES, h, { off: lineOf(h), ready: (lines) => lines[0]! });
    return r.state === "needs-you" ? r : { ...r, line: lineOf(h) };
  },
  leaves: (h) => SYNC_CAPABILITIES[0]!.leaves(h),
  syncRows: () => [],
  commands: [
    { id: "sync", group: "Settings", icon: "cloud", label: "Sync", keywords: "bucket r2 backup browsers", run: (p) => p.pages.open("/options.html#connect-sync") },
    { id: "link", group: "Settings", icon: "link", label: "Link another device", keywords: "code device sync paste join", run: (p) => p.pages.open("/options.html#link-browser") },
  ],
  e2e: ["sync", "sync-exits", "link-code", "devices"],
});
