import { chatSiteFor, web } from "@gonnakeepthis/adapter-chat";
import { blueskyAdapter } from "@gonnakeepthis/adapter-bluesky";
import { redditAdapter } from "@gonnakeepthis/adapter-reddit";
import type { ComposerSite } from "@gonnakeepthis/core";
import { createPicker, type Picker } from "@/lib/picker/overlay";
import { browserClipboard } from "@/lib/picker/transfer";
import { PICKER_COPY_MESSAGE, PICKER_START_MESSAGE } from "@/lib/picker/messages";
import { installPickerKey } from "@/lib/picker/page-key";
import { firstKeyNote, KEY_NOTE_PREFIX } from "@/lib/picker/first-key";
import { SHORTCUTS_MESSAGE, type ShortcutsReply } from "@/lib/shortcut-keys";
import { deepActiveElement, isEditable } from "@gonnakeepthis/core";
import { SHOWN_SITES } from "@/lib/sites";
import { sendDiary } from "@/lib/diary-send";
import { OPEN_ITEM_MESSAGE } from "@/lib/maker-messages";

/** Sites whose reply boxes the picker knows. Any other text box gets the generic paste (adapter-chat web). */
function siteFor(hostname: string): ComposerSite | undefined {
  if (/(^|\.)reddit\.com$/.test(hostname)) return redditAdapter;
  if (/^bsky\.app$/.test(hostname)) return blueskyAdapter;
  return chatSiteFor(hostname);
}

declare global {
  // Survives repeated injections into the same page (one per shortcut press).
  var __gonnakeepthisPicker: Picker | undefined;
  // When the page's own key listener last toggled the picker (lib/picker/page-key.ts).
  var __gonnakeepthisPickerKeyAt: number | undefined;
  // A site script of ours already hears the shortcuts in this page (lib/shortcut-keys.ts).
  var __gonnakeepthisKeysHeard: boolean | undefined;
}

/**
 * Injected by the background worker when the picker shortcut is pressed or
 * its right-click entry is chosen (activeTab), so no site needs a standing
 * permission for it. Each press runs this again; the first creates the
 * picker and later ones toggle it.
 */
export default defineContentScript({
  registration: "runtime",
  main() {
    const first = !globalThis.__gonnakeepthisPicker;
    const picker = (globalThis.__gonnakeepthisPicker ??= createPicker({
      adapter: siteFor(location.hostname),
      fallback: web,
      // Firefox: the worker copies (clipboard.setImageData), which needs no fresh key press
      // and takes no promise across the content script's wall.
      ...(import.meta.env.FIREFOX
        ? {
            clipboard: {
              ...browserClipboard,
              copyStill: async (id: string) => {
                const reply = (await browser.runtime.sendMessage({ type: PICKER_COPY_MESSAGE, id })) as { ok: boolean; error?: string } | undefined;
                if (!reply?.ok) throw new Error(reply?.error ?? "the copy did not happen");
              },
            },
          }
        : {}),
      send: (request) => browser.runtime.sendMessage(request),
      openItem: (id) => void browser.runtime.sendMessage({ type: OPEN_ITEM_MESSAGE, id }).catch(() => undefined),
      diary: (entry) => sendDiary((m) => browser.runtime.sendMessage(m), entry),
      goTo: (where) => void browser.runtime.sendMessage({ type: PICKER_START_MESSAGE, where }).catch(() => undefined),
    }));
    // Firefox on a Mac, opened from a text box (the right-click, since the shortcut types a character
    // there) on a site no script of ours hears: say once per site why, and where it can be turned on.
    if (import.meta.env.FIREFOX && first && /Mac/.test(navigator.platform) && !globalThis.__gonnakeepthisKeysHeard && isEditable(deepActiveElement(document))) {
      const note = firstKeyNote(location.href, SHOWN_SITES);
      const key = `${KEY_NOTE_PREFIX}${location.hostname}`;
      // Only while the shortcut uses Option: Control+Shift (the default here) reaches Firefox from a text box.
      void Promise.all([browser.storage.local.get(key), browser.runtime.sendMessage({ type: SHORTCUTS_MESSAGE }) as Promise<ShortcutsReply | undefined>])
        .then(([got, keys]) => {
          if (got[key] || !/Alt/.test(keys?.all?.["open-picker"] ?? "")) return;
          picker.say({
            text: note.text,
            ...(note.site ? { action: { label: "Open Sites", run: () => void browser.runtime.sendMessage({ type: PICKER_START_MESSAGE, where: "sites" }).catch(() => undefined) } } : {}),
          });
          // Its own key per site: nothing else writes it.
          return browser.storage.local.set({ [key]: true });
        })
        .catch(() => undefined);
    }
    // The page's key listener already toggled it for this press; the browser ran the command too.
    const at = globalThis.__gonnakeepthisPickerKeyAt;
    if (at === undefined || Date.now() - at > 400) picker.toggle();
    // Firefox misses its shortcut inside text boxes on a Mac (lib/shortcut-keys.ts). Once the picker
    // is in a page, the page itself listens for it, so after one right-click the shortcut works there.
    if (first && import.meta.env.FIREFOX) {
      installPickerKey(browser as never, () => {
        globalThis.__gonnakeepthisPickerKeyAt = Date.now();
        picker.toggle();
      });
    }
  },
});
