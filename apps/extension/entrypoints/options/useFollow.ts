import { useEffect } from "react";
import { platform } from "../../lib/platform";

/**
 * Reloads when these stored settings change while the page is open: settings
 * sync brings changes from other devices, so a section loaded once would
 * show yesterday's answer next to one that is current.
 */
export function useFollowStorage(keys: readonly string[], reload: () => void): void {
  useEffect(() => {
    return platform().storage.watch(keys, reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join("|")]);
}
