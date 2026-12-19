/**
 * The extension's keyboard shortcuts, pressed inside a page's text box.
 *
 * Firefox runs extension commands as browser key handlers that only see a
 * key press the page left alone. On a Mac, Option (Alt) with a letter types a
 * character (Option+Shift+K types the Apple logo), so in a text box or a
 * contenteditable editor (Reddit's reply box) the editor takes the press to
 * type it and the command never runs. A page that handles the key itself
 * blocks it the same way on any OS.
 *
 * The content scripts that already run on a site (Reddit, Bluesky, sites the
 * user turned on) therefore listen for the same bindings themselves, by
 * physical key (event.code) when Option has changed the character, stop the
 * page from typing it, and ask the worker to run the command. The worker
 * drops a second run of the same command right after (runCommandOnce), in
 * case the browser ran it too.
 */

export interface ParsedShortcut {
  alt: boolean;
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  /** Upper-case letter or digit, or a key name such as "Comma", "Home", "F5". */
  key: string;
}

/** What a content script needs from a keydown event. */
export interface KeyLike {
  key: string;
  code: string;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

const SYMBOLS: Record<string, keyof Omit<ParsedShortcut, "key">> = { "⌥": "alt", "⇧": "shift", "⌃": "ctrl", "⌘": "meta" };
const NAMED: Record<string, string> = { ",": "Comma", ".": "Period", " ": "Space", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right" };
/** Manifest key names to KeyboardEvent.key values. */
const KEY_VALUES: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Space: " ",
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};

/**
 * Reads a shortcut as commands.getAll() reports it: "Alt+Shift+K" (Firefox,
 * Chrome on Windows and Linux), "⌥⇧K" (Chrome on a Mac). In Firefox on a Mac
 * "Ctrl" means Command and "MacCtrl" means Control. Returns undefined for an
 * unset shortcut or one without a modifier.
 */
export function parseShortcut(shortcut: string | undefined, mac: boolean): ParsedShortcut | undefined {
  const text = (shortcut ?? "").trim();
  if (!text) return undefined;
  const out: ParsedShortcut = { alt: false, shift: false, ctrl: false, meta: false, key: "" };
  let parts: string[];
  if (text.includes("+") && text.length > 1) parts = text.split("+").map((p) => p.trim());
  else {
    // Symbol form: modifiers first, then the key.
    let i = 0;
    while (i < text.length && SYMBOLS[text[i]!]) out[SYMBOLS[text[i++]!]!] = true;
    parts = [text.slice(i)];
  }
  const key = parts.pop() ?? "";
  for (const part of parts) {
    const p = part.toLowerCase();
    if (p === "alt" || p === "option") out.alt = true;
    else if (p === "shift") out.shift = true;
    else if (p === "macctrl") out.ctrl = true;
    else if (p === "command" || p === "cmd" || p === "meta") out.meta = true;
    else if (p === "ctrl" || p === "control") out[mac ? "meta" : "ctrl"] = true;
    else return undefined;
  }
  out.key = NAMED[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  if (!out.key || !(out.alt || out.ctrl || out.meta)) return undefined;
  return out;
}

/** Whether a key press is this shortcut, whatever character Option made of it. */
export function matchesShortcut(e: KeyLike, s: ParsedShortcut): boolean {
  if (e.altKey !== s.alt || e.shiftKey !== s.shift || e.ctrlKey !== s.ctrl || e.metaKey !== s.meta) return false;
  if (/^[A-Z]$/.test(s.key)) {
    // The letter the layout gives (as the browser matches it), else the key
    // at that letter's place when Option turned it into a symbol.
    if (/^[a-z]$/i.test(e.key)) return e.key.toUpperCase() === s.key;
    return e.code === `Key${s.key}`;
  }
  if (/^[0-9]$/.test(s.key)) return e.key === s.key || e.code === `Digit${s.key}`;
  return e.key === (KEY_VALUES[s.key] ?? s.key) || e.code === s.key;
}

/** The commands a page's key press may run through the worker. */
export const PAGE_COMMANDS = ["open-picker", "keep-focused", "toggle-keep-buttons"] as const;
export type PageCommand = (typeof PAGE_COMMANDS)[number];

export const RUN_COMMAND_MESSAGE = "gonnakeepthis/run-command";
export const SHORTCUTS_MESSAGE = "gonnakeepthis/shortcuts";

/** The worker's answer to SHORTCUTS_MESSAGE. */
export interface ShortcutsReply {
  /** The keep-focused binding, shown on the Keep button. */
  keep?: string;
  /** Every command's binding, by command name. */
  all?: Record<string, string>;
}

interface FallbackApi {
  runtime: { sendMessage(message: unknown): Promise<unknown> };
}

/**
 * Listens for the extension's shortcuts in the page (Firefox only; Chrome
 * takes command keys before the page sees them). Returns a remover.
 */
export function installShortcutFallback(
  api: FallbackApi,
  win: Window = window,
  commands: readonly PageCommand[] = PAGE_COMMANDS,
): () => void {
  const mac = /Mac|iPhone|iPad/.test(win.navigator.platform);
  let bindings: Array<{ command: PageCommand; shortcut: ParsedShortcut }> = [];
  // The picker, injected later into this page, then knows the keys are already heard here (lib/picker/first-key.ts).
  (globalThis as { __gonnakeepthisKeysHeard?: boolean }).__gonnakeepthisKeysHeard = true;

  const load = () =>
    api.runtime
      .sendMessage({ type: SHORTCUTS_MESSAGE })
      .then((reply) => {
        const all = (reply as ShortcutsReply | undefined)?.all ?? {};
        bindings = commands.flatMap((command) => {
          const shortcut = parseShortcut(all[command], mac);
          return shortcut ? [{ command, shortcut }] : [];
        });
      })
      .catch(() => undefined);

  const onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    const hit = bindings.find((b) => matchesShortcut(e, b.shortcut));
    if (!hit) return;
    // Keeps the editor from typing the Option character, and the page from acting on it.
    e.preventDefault();
    e.stopImmediatePropagation();
    void api.runtime.sendMessage({ type: RUN_COMMAND_MESSAGE, command: hit.command }).catch(() => undefined);
  };
  // Rebinding happens in the browser's settings; pick it up when the user comes back.
  const onFocus = () => void load();

  void load();
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("focus", onFocus);
  return () => {
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("focus", onFocus);
  };
}

/** Runs a command unless the same one just ran for the same tab (the browser and the page both caught the key). */
export function runCommandOnce(windowMs = 350, now: () => number = Date.now) {
  const last = new Map<string, number>();
  return (command: string, tabId: number | undefined, run: () => void): boolean => {
    const id = `${command}:${tabId ?? "-"}`;
    const t = now();
    const prev = last.get(id);
    last.set(id, t);
    if (prev !== undefined && t - prev < windowMs) return false;
    run();
    return true;
  };
}
