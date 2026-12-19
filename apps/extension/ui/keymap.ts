/**
 * One key map for every place a picture can be acted on: the picker (in a
 * reply box, the toolbar popup and the sidebar), the library grid and an
 * open item. The handlers, the hint rows and the Keyboard shortcuts sheet
 * all read from here, so a key can't mean two things in two places.
 *
 * The rule: in a picker Enter sends (inserts into the reply box, or copies
 * where it can't). The library has no reply to send to, so there Enter opens.
 * ⌘/Ctrl+C copies, ⇧Enter downloads and ⌘/Ctrl+Enter opens everywhere;
 * where no search box holds the letters (the grid, an open item), the bare
 * letter does the same.
 */

export type Surface = "picker" | "library" | "detail";
export type ItemAction = "send" | "copy" | "open" | "download" | "link" | "file" | "favourite" | "unkeep" | "around" | "peek" | "version";

export interface Combo {
  /** KeyboardEvent.key; single letters are matched case-insensitively. */
  key: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

const enter = (more: Omit<Combo, "key"> = {}): Combo => ({ key: "Enter", ...more });
const letter = (key: string, mod = false): Combo => ({ key, mod });
const UNKEEP: Combo[] = [{ key: "Delete" }, { key: "Backspace" }];

/** The first combo of each list is the one hints show; the rest are aliases. */
export const KEYMAP: Record<ItemAction, Partial<Record<Surface, Combo[]>>> = {
  send: { picker: [enter()] },
  open: { picker: [enter({ mod: true })], library: [enter(), enter({ mod: true })] },
  copy: { picker: [letter("c", true)], library: [letter("c"), letter("c", true)], detail: [letter("c"), letter("c", true)] },
  // Never ⌘/Ctrl+D: that is the browser's bookmark key.
  download: { picker: [enter({ shift: true })], library: [enter({ shift: true }), letter("d")], detail: [enter({ shift: true }), letter("d")] },
  link: { picker: [enter({ alt: true })] },
  file: { picker: [enter({ mod: true, shift: true })], library: [letter("s")], detail: [letter("s")] },
  favourite: { library: [letter("f")], detail: [letter("f")] },
  unkeep: { library: UNKEEP, detail: UNKEEP },
  // Everything else in order of closeness to this one.
  around: { library: [letter(".")], detail: [letter(".")] },
  // The picker's Peek: the selected picture bigger, beside the panel, with the doors around it. Space types.
  peek: { picker: [letter("i", true)] },
  // The next version of a picture that has several (⇧ or ← for the one before). Letters type in a picker, so ⌥ and an arrow there.
  version: { picker: [{ key: "ArrowRight", alt: true }, { key: "ArrowLeft", alt: true }], library: [letter("v")], detail: [letter("v")] },
};

/** What each action is called in hints and in the shortcuts sheet. */
export const ACTION_WORDS: Record<ItemAction, string> = {
  send: "send",
  copy: "copy",
  open: "open",
  download: "download",
  link: "copy the link",
  file: "show the file in its folder",
  favourite: "favourite",
  unkeep: "unkeep (with undo)",
  around: "everything around it, closest first",
  peek: "peek: a closer look, and what is around it",
  version: "the next version of it, when it has several",
};

/** The one-word form for hint rows, where room is short. */
export const HINT_WORDS: Record<ItemAction, string> = { ...ACTION_WORDS, link: "link", file: "file", unkeep: "unkeep", around: "around this", peek: "peek", version: "next version" };

interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

const sameKey = (want: string, got: string) => (want.length === 1 ? got.toLowerCase() === want : got === want);

function matches(c: Combo, e: KeyLike): boolean {
  // A bare letter ignores Shift, so Caps Lock and ⇧C still copy.
  const shiftOk = c.key.length === 1 && !c.mod ? true : !!c.shift === e.shiftKey;
  return sameKey(c.key, e.key) && !!c.mod === (e.metaKey || e.ctrlKey) && !!c.alt === e.altKey && shiftOk;
}

/** The action a key press asks for on this surface, if any. */
export function actionFor(surface: Surface, e: KeyLike): ItemAction | undefined {
  for (const action of Object.keys(KEYMAP) as ItemAction[]) {
    if (KEYMAP[action][surface]?.some((c) => matches(c, e))) return action;
  }
  return undefined;
}

export const isMacPlatform = (platform = typeof navigator === "undefined" ? "" : navigator.platform) => /Mac|iPhone|iPad/.test(platform);

const KEY_NAMES: Record<string, string> = { Enter: "↵", Delete: "Del", Backspace: "⌫", Escape: "Esc", ArrowRight: "→", ArrowLeft: "←" };

/** The keys of a combo, one cap each: ["⌘", "D"] on a Mac, ["Ctrl", "D"] elsewhere. */
export function comboKeys(c: Combo, mac = isMacPlatform()): string[] {
  return [
    ...(c.mod ? [mac ? "⌘" : "Ctrl"] : []),
    ...(c.shift ? [mac ? "⇧" : "Shift"] : []),
    ...(c.alt ? [mac ? "⌥" : "Alt"] : []),
    KEY_NAMES[c.key] ?? c.key.toUpperCase(),
  ];
}

/** A combo as one short label for a hint row: "⌘C", "Ctrl+C", "⇧↵". */
export function comboLabel(c: Combo, mac = isMacPlatform()): string {
  return comboKeys(c, mac).join(mac ? "" : "+");
}

/** The key a hint shows for an action here, or undefined when it has none. */
export function keyFor(surface: Surface, action: ItemAction, mac = isMacPlatform()): string | undefined {
  const c = KEYMAP[action][surface]?.[0];
  return c && comboLabel(c, mac);
}

/** A hint row: [key, word] for each action that exists on this surface. */
export function hintPairs(surface: Surface, actions: ItemAction[], mac = isMacPlatform()): [string, string][] {
  return actions.flatMap((a) => {
    const key = keyFor(surface, a, mac);
    return key ? [[key, HINT_WORDS[a]] as [string, string]] : [];
  });
}
