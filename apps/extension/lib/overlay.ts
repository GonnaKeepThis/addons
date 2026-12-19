import type { SiteAdapter } from "@gonnakeepthis/core";
import { KEPT_MESSAGE, type KeptRequest, type KeptResponse } from "./kept";
import { moment } from "../ui/copy";
import { SILENT, SILENT_TITLE, showNotice } from "./keep-toast";
import { UNKEEP_MESSAGE, UNKEEP_UNDO_MESSAGE, type UnkeepResponse } from "./unkeep-messages";
import type { SaveRequest, SaveResponse } from "./messages";
import { KEEP_FOCUSED_MESSAGE, OVERLAY_KEY, type OverlaySettings, overlayShown, parseOverlay, changeOverlay, saveOverlay, siteName, withSite } from "./overlay-settings";
import { mountSaveButton, type SaveButton } from "./save-button";
import { prettyShortcut } from "./shortcut-label";

interface OverlayApi {
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> };
    onChanged: {
      addListener(fn: (changes: Record<string, { newValue?: unknown; oldValue?: unknown }>, area: string) => void): void;
      removeListener(fn: (changes: Record<string, { newValue?: unknown; oldValue?: unknown }>, area: string) => void): void;
    };
  };
  runtime: {
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(fn: (message: unknown) => Promise<unknown> | undefined): void;
      removeListener(fn: (message: unknown) => Promise<unknown> | undefined): void;
    };
  };
}

export type KeepFocusedReply = "keeping" | "nothing" | "off";

const BRING_BACK = "Right-click still keeps. Bring them back from the toolbar button's right-click menu.";

/**
 * The Keep button on a site, following the on/off switches live: every open
 * tab mounts or removes it the moment the setting changes, without a reload.
 * The tab the user is looking at says what happened, with an Undo.
 */
export function mountOverlay(adapter: SiteAdapter, site: string, api: OverlayApi, doc: Document = document): () => void {
  const name = siteName(site);
  let settings: OverlaySettings | undefined;
  let button: SaveButton | undefined;

  const apply = () => {
    const shown = settings ? overlayShown(settings, site) : false;
    if (shown && !button) {
      const save = async (request: SaveRequest): Promise<SaveResponse> => {
        const response = (await api.runtime.sendMessage(request)) as SaveResponse;
        // The first keep ever carries a one-time tip on how to find it again;
        // a video that came without its sound says so, so nothing promised sound.
        // A GIF kept as its looping video has no sound to miss: only a whole video says so.
        const silent = response?.ok && response.silent && request.video === true;
        const sub = response?.ok ? [silent ? SILENT : "", response.hint ?? ""].filter(Boolean).join(" ") : "";
        if (sub) showNotice({ kind: "saved", title: silent ? SILENT_TITLE : moment("kept"), sub, ms: 9000 }, doc);
        return response;
      };
      button = mountSaveButton(adapter, save, {
        doc,
        onUnkeep: async (id, candidate) => {
          const reply = (await api.runtime.sendMessage({ type: UNKEEP_MESSAGE, id })) as UnkeepResponse | undefined;
          if (!reply?.ok) {
            showNotice({ kind: "error", title: "Could not remove it", ...(reply ? { sub: reply.error } : {}), ms: 6000 }, doc);
            return false;
          }
          const undo = async () => {
            const back = (await api.runtime.sendMessage({ type: UNKEEP_UNDO_MESSAGE, id })) as UnkeepResponse | undefined;
            if (back?.ok) {
              button?.setKept(id, candidate.url);
              showNotice({ kind: "saved", title: "Back in your library", ms: 2600 }, doc);
            } else showNotice({ kind: "error", title: "Could not undo", ...(back ? { sub: back.error } : {}), ms: 6000 }, doc);
          };
          showNotice({ kind: "info", title: moment("unkept"), action: { label: "Undo", run: () => void undo() }, ms: 8000 }, doc);
          return true;
        },
        isKept: async (candidate) => {
          const request: KeptRequest = { type: KEPT_MESSAGE, urls: [candidate.url, ...(adapter.originalGuesses?.(candidate) ?? [])].slice(0, 8) };
          const reply = (await api.runtime.sendMessage(request)) as KeptResponse | undefined;
          return typeof reply?.id === "string" ? reply.id : undefined;
        },
        keyHint: async () => {
          const reply = await api.runtime.sendMessage({ type: "gonnakeepthis/shortcuts" });
          const keep = (reply as { keep?: string } | undefined)?.keep;
          return keep && prettyShortcut(keep, /Mac/.test(navigator.platform));
        },
      });
    } else if (!shown && button) {
      button.unmount();
      button = undefined;
    }
  };

  const announce = (before: OverlaySettings, after: OverlaySettings) => {
    if (doc.visibilityState !== "visible") return;
    const was = overlayShown(before, site);
    const now = overlayShown(after, site);
    if (was === now) return;
    const undo = { label: "Undo", run: () => void saveOverlay(api, before) };
    if (now) showNotice({ kind: "info", title: `Keep buttons are back on ${name}`, ms: 2600 }, doc);
    else if (!after.enabled) showNotice({ kind: "info", title: "Keep buttons off everywhere", sub: BRING_BACK, action: undo, ms: 7000 }, doc);
    else showNotice({ kind: "info", title: `Keep buttons hidden on ${name}`, sub: BRING_BACK, action: undo, ms: 7000 }, doc);
  };

  const onChanged = (changes: Record<string, { newValue?: unknown; oldValue?: unknown }>, area: string) => {
    if (area !== "local" || !(OVERLAY_KEY in changes)) return;
    const before = settings ?? parseOverlay(changes[OVERLAY_KEY]!.oldValue);
    settings = parseOverlay(changes[OVERLAY_KEY]!.newValue);
    apply();
    announce(before, settings);
  };
  api.storage.onChanged.addListener(onChanged);

  // The keyboard route: the extension's shortcut (a browser command, so no
  // page key is taken) keeps whatever the button is showing for.
  const onMessage = (message: unknown): Promise<KeepFocusedReply> | undefined => {
    if ((message as { type?: unknown } | null)?.type !== KEEP_FOCUSED_MESSAGE) return undefined;
    if (doc.visibilityState !== "visible") return undefined;
    if (!button) {
      if (settings && !overlayShown(settings, site)) {
        const current = settings;
        showNotice(
          {
            kind: "info",
            title: `Keep buttons are off on ${name}`,
            sub: "Turn them on to keep with the keyboard, or right-click a picture and pick Keep this.",
            action: { label: "Turn on", run: () => void changeOverlay(api, (now) => withSite(now, site, true)) },
            ms: 7000,
          },
          doc,
        );
        return Promise.resolve("off");
      }
      return Promise.resolve("nothing");
    }
    if (button.keepCurrent()) return Promise.resolve("keeping");
    showNotice({ kind: "info", title: "Nothing to keep yet", sub: "Tab to a picture or point at one, then press the shortcut again.", ms: 4000 }, doc);
    return Promise.resolve("nothing");
  };
  api.runtime.onMessage.addListener(onMessage);

  void api.storage.local
    .get(OVERLAY_KEY)
    .then((items) => {
      // A change that arrived first is newer than this read.
      settings ??= parseOverlay(items[OVERLAY_KEY]);
      apply();
    })
    .catch(() => {
      settings ??= parseOverlay(undefined);
      apply();
    });

  return () => {
    api.storage.onChanged.removeListener(onChanged);
    api.runtime.onMessage.removeListener(onMessage);
    button?.unmount();
    button = undefined;
  };
}
