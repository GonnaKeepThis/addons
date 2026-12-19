import { matchesShortcut, parseShortcut, type ParsedShortcut, SHORTCUTS_MESSAGE, type ShortcutsReply } from "../shortcut-keys";
import { PICKER_COMMAND } from "./open";

interface Api {
  runtime: { sendMessage(message: unknown): Promise<unknown> };
}

/**
 * The picker shortcut, heard by the page the picker is already in (Firefox
 * only; see lib/shortcut-keys.ts for why Firefox misses it in text boxes).
 * The picker script stays in a page once injected, so on a site without a
 * content script of ours (Discord, Slack, WhatsApp Web...) one right-click
 * "Open the reaction picker" makes the shortcut work there until the page
 * reloads, with no access to the site asked for. Toggles in the page
 * directly: no round trip to the worker, and the key press still counts as
 * the user's gesture for the clipboard.
 */
export function installPickerKey(api: Api, toggle: () => void, win: Window = window): () => void {
  const mac = /Mac|iPhone|iPad/.test(win.navigator.platform);
  let shortcut: ParsedShortcut | undefined;
  const load = () =>
    api.runtime
      .sendMessage({ type: SHORTCUTS_MESSAGE })
      .then((reply) => {
        shortcut = parseShortcut((reply as ShortcutsReply | undefined)?.all?.[PICKER_COMMAND], mac);
      })
      .catch(() => undefined);
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || !shortcut || !matchesShortcut(e, shortcut)) return;
    // Keeps the editor from typing the Option character (the Apple logo for K).
    e.preventDefault();
    e.stopImmediatePropagation();
    toggle();
  };
  const onFocus = () => void load();
  void load();
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("focus", onFocus);
  return () => {
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("focus", onFocus);
  };
}
