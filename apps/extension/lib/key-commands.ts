import { changeOverlay, siteForUrl, TOGGLE_OVERLAY_COMMAND, toggled } from "./overlay-settings";
import type { KeyValueStore } from "./platform";
import { changeQuietly } from "./settings-sync";
import { parseThreadMap, THREAD_MAP_COMMAND, THREAD_MAP_KEY } from "./thread-map-settings";

export type CommandTab = { id?: number; url?: string; windowId?: number };
export type CommandHandlers = Readonly<Record<string, (tab: CommandTab | undefined) => void>>;

/** Runs the one handler the command names; any other command does nothing. Returns whether one ran. */
export function dispatchCommand(command: string, tab: CommandTab | undefined, handlers: CommandHandlers): boolean {
  const run = Object.hasOwn(handlers, command) ? handlers[command] : undefined;
  run?.(tab);
  return Boolean(run);
}

/** The shortcuts that only flip a stored switch; open tabs follow at once. */
export function switchCommands(storage: KeyValueStore): CommandHandlers {
  return {
    // Keep buttons on or off (lib/overlay.ts).
    // A quick switch for the moment (a screen share): it stays on this device; the Settings switch travels.
    [TOGGLE_OVERLAY_COMMAND]: (tab) => {
      changeQuietly(["overlay."]);
      void changeOverlay(storage, (s) => toggled(s, siteForUrl(tab?.url)));
    },
    // The thread map on Reddit threads (lib/thread-map.ts).
    [THREAD_MAP_COMMAND]: () =>
      void storage.update(THREAD_MAP_KEY, (v) => ({ [THREAD_MAP_KEY]: { shown: !parseThreadMap(v[THREAD_MAP_KEY]).shown } })),
  };
}
