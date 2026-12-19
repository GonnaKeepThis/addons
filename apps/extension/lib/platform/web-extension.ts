import { exclusive, updateKeys } from "./exclusive";
import type { AccessQuery, DownloadsApi, Platform, StorageChange } from "./types";

/**
 * The platform as a browser extension (Firefox MV2, Chrome MV3). Every
 * method looks the browser API up when called, so importing this costs
 * nothing in tests or in pages where an API is missing.
 *
 * Firefox also asks for consent to send website content off the device
 * (`data_collection_permissions`, Firefox 140+). Everything that leaves is
 * website content: kept pictures and the comment text kept with them.
 */
const DATA_COLLECTION = ["websiteContent"];

type Loose = Record<string, unknown> & typeof browser;
const b = () => browser as Loose;

const raw = {
  get: (keys: string | string[] | null) => b().storage.local.get(keys as never) as Promise<Record<string, unknown>>,
  set: (items: Record<string, unknown>) => b().storage.local.set(items),
  remove: (keys: string | string[]) => b().storage.local.remove(keys),
};

export function webExtensionPlatform(firefox: boolean): Platform {
  return {
    shell: "web-extension",
    family: firefox ? "firefox" : "chromium",
    storage: {
      get: (keys) => raw.get(keys),
      // Plain writes wait their turn too, so none lands inside an update().
      set: (items) => exclusive(() => raw.set(items)),
      remove: (keys) => exclusive(() => raw.remove(keys)),
      update: (keys, change) => exclusive(() => updateKeys(raw, keys, change)),
      watch(keys, listener) {
        const on = (changes: Record<string, StorageChange>, area: string) => {
          if (area !== "local") return;
          if (keys && !keys.some((k) => k in changes)) return;
          listener(changes);
        };
        b().storage.onChanged.addListener(on as never);
        return () => b().storage.onChanged.removeListener(on as never);
      },
    },
    messages: {
      send: <T>(message: unknown) => b().runtime.sendMessage(message) as Promise<T>,
    },
    permissions: {
      has: (q: AccessQuery) => b().permissions.contains(q as never),
      request(q) {
        const { dataConsent, ...rest } = q;
        const request =
          firefox && dataConsent ? { ...rest, data_collection: Array.isArray(dataConsent) ? [...dataConsent] : DATA_COLLECTION } : rest;
        // No await before this: it must stay inside the click.
        try {
          return b().permissions.request(request as never);
        } catch (error) {
          return Promise.reject(error);
        }
      },
      async hasDataConsent() {
        if (!firefox) return true;
        const all = (await b().permissions.getAll()) as { data_collection?: string[] };
        if (!all.data_collection) return true;
        return DATA_COLLECTION.every((type) => all.data_collection!.includes(type));
      },
      onAdded(listener) {
        const on = () => listener();
        b().permissions.onAdded.addListener(on);
        return () => b().permissions.onAdded.removeListener(on);
      },
      remove: (q) => b().permissions.remove(q as never),
      onRemoved(listener) {
        const on = () => listener();
        b().permissions.onRemoved.addListener(on);
        return () => b().permissions.onRemoved.removeListener(on);
      },
    },
    pages: {
      url: (path) => b().runtime.getURL(path as "/options.html"),
      async open(pathOrUrl) {
        const url = pathOrUrl.startsWith("/") ? b().runtime.getURL(pathOrUrl as "/options.html") : pathOrUrl;
        await b().tabs.create({ url });
      },
      openSettings: () => b().runtime.openOptionsPage(),
      async current() {
        const [tab] = await b().tabs.query({ active: true, currentWindow: true });
        return tab ? (tab.url ? { url: tab.url } : {}) : undefined;
      },
    },
    commands: {
      all: async () => (b().commands?.getAll ? b().commands.getAll() : []),
      ...(firefox
        ? {
            update: (detail: { name: string; shortcut: string }) => (b().commands as unknown as { update(d: object): Promise<void> }).update(detail),
            reset: (name: string) => (b().commands as unknown as { reset(n: string): Promise<void> }).reset(name),
          }
        : {}),
      canOpenSettings: () => !firefox || typeof (b().commands as unknown as { openShortcutSettings?: unknown })?.openShortcutSettings === "function",
      // Firefox 137+ has an API for it; Chrome a page that a tab can open (a plain link to it is refused).
      async openSettings() {
        const commands = b().commands as unknown as { openShortcutSettings?: () => Promise<void> };
        if (commands.openShortcutSettings) await commands.openShortcutSettings().catch(() => undefined);
        else if (!firefox) await b().tabs.create({ url: "chrome://extensions/shortcuts" });
      },
    },
    files: {
      downloads: () => (b() as unknown as { downloads?: DownloadsApi }).downloads,
      async show(id) {
        const downloads = (b() as unknown as { downloads?: { show(id: number): Promise<unknown> | void } }).downloads;
        if (!downloads) throw new Error("Downloads are not allowed here");
        // Firefox answers false, without an error, when it could not show the file.
        if ((await downloads.show(id)) === false) throw new Error("The browser could not show the file");
      },
      showDownloads() {
        (b() as unknown as { downloads?: { showDefaultFolder(): void } }).downloads?.showDefaultFolder();
      },
    },
    system: {
      os: () =>
        b()
          .runtime.getPlatformInfo()
          .then((p) => p.os as string)
          .catch(() => ""),
      version: () => b().runtime.getManifest().version,
      toolbarButton: () => b().action ?? (b() as unknown as { browserAction?: unknown }).browserAction,
      suggestedKeys: () => ((b().runtime.getManifest() as { commands?: Record<string, { suggested_key?: Record<string, string> }> }).commands ?? {}),
      async installType() {
        try {
          return (await (b() as unknown as { management?: { getSelf(): Promise<{ installType?: string }> } }).management?.getSelf())?.installType;
        } catch {
          return undefined;
        }
      },
    },
  };
}
