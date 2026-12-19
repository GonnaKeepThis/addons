import { useEffect, useState } from "react";
import { FOLDER_KEY, parseFolderSettings } from "../lib/folder-mirror";
import { type FirstSteps, FIRST_STEPS_HIDDEN_KEY, firstSteps, isOnToolbar } from "../lib/first-steps";
import { loadSettings as loadSyncSettings } from "../lib/remote-settings";
import { getStorage, onLibraryChange } from "../lib/storage";
import { platform } from "../lib/platform";

/** The first steps, kept current while the page is open (lib/first-steps.ts). */
export function useFirstSteps(): { steps?: FirstSteps; hidden: boolean; hide: () => void; pinned?: boolean } {
  const [steps, setSteps] = useState<FirstSteps>();
  const [hidden, setHidden] = useState(true);
  const [pinned, setPinned] = useState<boolean>();
  useEffect(() => {
    let live = true;
    const read = async () => {
      const captures = await getStorage().listCaptures().catch(() => []);
      const got = await platform().storage.get([FOLDER_KEY, FIRST_STEPS_HIDDEN_KEY]);
      const sync = await loadSyncSettings().catch(() => undefined);
      const safe = !!sync?.enabled || parseFolderSettings(got[FOLDER_KEY]).enabled;
      const onToolbar = await isOnToolbar(platform().system.toolbarButton());
      if (!live) return;
      setSteps(firstSteps(captures, safe));
      setHidden(got[FIRST_STEPS_HIDDEN_KEY] === true);
      setPinned(onToolbar);
    };
    void read();
    // Gathered: an import writes a record per file, and each read here is the whole library.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void read(), 1000);
    };
    const stop = onLibraryChange(soon);
    const stopStorage = platform().storage.watch(null, soon);
    // Back from Reddit or a reply box: the steps may have been done there.
    const onFocus = () => void read();
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
      stopStorage();
      window.removeEventListener("focus", onFocus);
    };
  }, []);
  const hide = () => {
    setHidden(true);
    void platform().storage.set({ [FIRST_STEPS_HIDDEN_KEY]: true });
  };
  return { steps, hidden, hide, pinned };
}
