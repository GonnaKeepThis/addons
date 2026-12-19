import { useEffect, useState } from "react";
import { platform } from "../lib/platform";
import { loadSettings, loadStatus, SETTINGS_KEY, STATUS_KEY } from "../lib/remote-settings";
import { lineKeys, type SyncLineView, syncLineView } from "../lib/sync-line";

/**
 * Where this library syncs and how it went, in one line: the same button in
 * the popup, the sidebar and the library. It opens the Sync sheet in Settings.
 */

export { ago, type SyncLineView, syncLineView } from "../lib/sync-line";

export function SyncLine({ onOpen }: { onOpen?: () => void }) {
  const [view, setView] = useState<SyncLineView>();
  useEffect(() => {
    const read = async () => {
      const keys = lineKeys();
      const stored = keys.length ? await platform().storage.get([...keys]) : {};
      setView(syncLineView(await loadSettings(), await loadStatus(), new Date(), stored));
    };
    void read();
    const stop = platform().storage.watch([STATUS_KEY, SETTINGS_KEY, ...lineKeys()], () => void read());
    // "2 min ago" moves on by itself.
    const tick = setInterval(() => void read(), 60_000);
    return () => {
      stop();
      clearInterval(tick);
    };
  }, []);
  if (!view) return null;
  const open = () => {
    void platform().pages.open("/options.html#connect-sync");
    onOpen?.();
  };
  return (
    <button type="button" className="gk-syncline" title={view.title} aria-label={`${view.where} · ${view.what}`} onClick={open}>
      <span className={`gk-syncdot ${view.dot}`} />
      <b>{view.where}</b>
      <span className="what"> · {view.what}</span>
    </button>
  );
}
