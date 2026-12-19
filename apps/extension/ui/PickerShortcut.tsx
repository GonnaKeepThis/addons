import { useEffect, useState } from "react";
import { PICKER_COMMAND } from "../lib/picker/open";
import { platform } from "../lib/platform";
import { Kbd, Shortcut } from "./components";

/** Reads the picker command's current binding, so a rebound shortcut shows as it is. */
export function usePickerShortcut(): string | undefined {
  const [shortcut, setShortcut] = useState<string>();
  useEffect(() => {
    void platform()
      .commands.all()
      .then((commands) => setShortcut(commands.find((c) => c.name === PICKER_COMMAND)?.shortcut ?? ""))
      .catch(() => setShortcut(""));
  }, []);
  return shortcut;
}

/** Every command's current binding by name ("" when unset), undefined while loading. */
export function useCommandShortcuts(): Record<string, string> | undefined {
  const [all, setAll] = useState<Record<string, string>>();
  useEffect(() => {
    void platform()
      .commands.all()
      .then((commands) => setAll(Object.fromEntries(commands.filter((c) => c.name).map((c) => [c.name!, c.shortcut ?? ""]))))
      .catch(() => setAll({}));
  }, []);
  return all;
}

/**
 * Opens the browser's own shortcut page: Firefox 137+ has an API for it,
 * Chrome a page that a tab can open (a plain link to it is refused).
 */
export function openShortcutSettings(): void {
  void platform().commands.openSettings();
}

/**
 * The picker shortcut as keycaps. When there is none (cleared, or another
 * extension had the keys first), a button to set one.
 */
export function PickerShortcut() {
  return <CommandKeys shortcut={usePickerShortcut()} />;
}

/** One command's binding as keycaps, or a button to set one. */
export function CommandKeys({ shortcut }: { shortcut: string | undefined }) {
  if (shortcut === undefined) return <Kbd>…</Kbd>;
  if (!shortcut)
    return (
      <button
        type="button"
        className="gk-shortcut-unset"
        title="Another extension may have taken the keys. Pick your own."
        onClick={openShortcutSettings}
      >
        set a shortcut first
      </button>
    );
  return <Shortcut keys={shortcut} />;
}
