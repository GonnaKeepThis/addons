import { platform } from "../../lib/platform";
import { setMomentTheme, type Theme } from "../copy";

/**
 * The Look setting: Day (The Archive), Night (Xerox) or System (Day when the
 * computer is light, Night when it is dark). Stored on this device only
 * (lib/features/look.ts declares it); every page and every overlay on other
 * sites follows it live.
 */
export type Look = "day" | "night" | "system";
export type { Theme };

/** What a device shows before anyone chooses: Day. tokens.css falls back to Day too. */
export const DEFAULT_LOOK: Look = "day";

/** The stored key (browser.storage.local). Never travels. */
export const LOOK_KEY = "look";
/** A copy in the page's localStorage, so a page paints in the right look before storage answers. */
const CACHE_KEY = "gk-look";
/** The sticker shop's light/dark choice, read once to carry an explicit choice over. */
const OLD_THEME_KEY = "gk-theme";

export const LOOKS: readonly Look[] = ["day", "night", "system"];

export function parseLook(v: unknown): Look {
  return v === "day" || v === "night" || v === "system" ? v : DEFAULT_LOOK;
}

/** The theme a look shows, given whether the computer is set to dark. */
export function resolveLook(look: Look, prefersDark: boolean): Theme {
  if (look === "system") return prefersDark ? "night" : "day";
  return look;
}

const darkQuery = () => (typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : undefined);
const prefersDark = () => !!darkQuery()?.matches;

/** The look this page last knew, without waiting for storage. */
export function cachedLook(): Look {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) return parseLook(cached);
    // An explicit light/dark choice from the sticker shop carries over once.
    const old = localStorage.getItem(OLD_THEME_KEY);
    if (old === "light") return "day";
    if (old === "dark") return "night";
  } catch {
    // Private windows and pages without localStorage.
  }
  return DEFAULT_LOOK;
}

function cache(look: Look): void {
  try {
    localStorage.setItem(CACHE_KEY, look);
    localStorage.removeItem(OLD_THEME_KEY);
  } catch {
    // The choice still lives in storage.
  }
}

/** The theme showing on an element right now (pages: the root). */
export function currentTheme(el: HTMLElement | undefined = typeof document === "object" ? document.documentElement : undefined): Theme {
  return el?.dataset.theme === "night" ? "night" : "day";
}

/** Puts a look's theme on an element (the page root or an overlay's shadow host). */
export function applyLook(look: Look, el: HTMLElement = document.documentElement): Theme {
  const theme = resolveLook(look, prefersDark());
  el.dataset.theme = theme;
  el.dataset.look = look;
  return theme;
}

export async function readLook(): Promise<Look> {
  try {
    const got = await platform().storage.get(LOOK_KEY);
    return parseLook(got[LOOK_KEY]);
  } catch {
    return cachedLook();
  }
}

export async function setLook(look: Look): Promise<void> {
  cache(look);
  if (typeof document === "object") applyLook(look);
  await platform().storage.set({ [LOOK_KEY]: look });
}

/**
 * Keeps an element in the stored look: now from the page's copy, then from
 * storage, then on every change of the setting or of the computer's
 * light/dark. Returns a stop function. `onChange` hears each look shown.
 */
export function followLook(el: HTMLElement = document.documentElement, onChange?: (look: Look, theme: Theme) => void): () => void {
  const isPage = el === document.documentElement;
  let look: Look = isPage ? cachedLook() : DEFAULT_LOOK;
  const show = () => {
    const theme = applyLook(look, el);
    setMomentTheme(theme);
    onChange?.(look, theme);
  };
  show();
  let stopped = false;
  void readLook().then((stored) => {
    if (stopped) return;
    look = stored;
    if (isPage) cache(stored);
    show();
  });
  let unwatch = () => {};
  try {
    unwatch = platform().storage.watch([LOOK_KEY], (changes) => {
      look = parseLook(changes[LOOK_KEY]?.newValue);
      if (isPage) cache(look);
      show();
    });
  } catch {
    // No extension storage (a plain test page): the cached look stays.
  }
  const q = darkQuery();
  const onSystem = () => look === "system" && show();
  q?.addEventListener?.("change", onSystem);
  return () => {
    stopped = true;
    unwatch();
    q?.removeEventListener?.("change", onSystem);
  };
}

/** The next look in the toggle's cycle: Night, Day, System. */
export const nextLook = (l: Look): Look => LOOKS[(LOOKS.indexOf(l) + 1) % LOOKS.length]!;

/** The control's words. One wording in both themes. */
export const LOOK_NAMES: Record<Look, string> = { day: "Day", night: "Night", system: "System" };
export const lookLabel = (l: Look) => (l === "system" ? "Look: follows the system" : `Look: ${LOOK_NAMES[l]}`);
