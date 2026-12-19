import { platform } from "../lib/platform";
import { useEffect, useState } from "react";
import { mapSummary, THREAD_MAP_KEY, THREAD_MAP_STATUS, type ThreadMapStatus } from "../lib/thread-map-settings";
import { Icon } from "./icons";

/**
 * On a Reddit thread, the toolbar popup says how many reactions the thread
 * holds so far and offers the thread map: the rail of ticks on the page's
 * edge (lib/thread-map.ts). The only door to it besides the browser command,
 * so the page itself stays untouched until asked.
 */
export function ThreadHere() {
  const [here, setHere] = useState<ThreadMapStatus>();
  useEffect(() => {
    void (async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) return;
      const status = (await browser.tabs.sendMessage(tab.id, { type: THREAD_MAP_STATUS })) as ThreadMapStatus | undefined;
      if (status?.thread) setHere(status);
    })().catch(() => undefined); // no script in this tab: not a thread
  }, []);
  if (!here) return null;
  const flip = () => {
    void platform().storage.set({ [THREAD_MAP_KEY]: { shown: !here.shown } }).then(() => window.close());
  };
  return (
    <div className="follow-here" role="status">
      <Icon name="chat" />
      <span>
        <b>{mapSummary(here).split(" · ")[0]}</b> in this thread.
        {here.shown ? " The map is on the page's edge." : ""}
      </span>
      <button type="button" className={`gk-btn small${here.shown ? "" : " primary"}`} onClick={flip}>
        {here.shown ? "Hide the map" : "Show the map"}
      </button>
    </div>
  );
}
