import { useEffect, useState } from "react";
import { sourceOf } from "../lib/ai-core/reads";
import { notReadHere } from "../lib/ai-core/reads-words";
import { readingAiHere } from "../lib/ai-features";
import { loadAiSettings } from "../lib/ai-settings";
import { platform } from "../lib/platform";
import { getStorage } from "../lib/storage";

/**
 * In the toolbar window, on a site the person has kept from whose source is
 * off: one line that says the connected AI does not read those keeps, and
 * the way to the switch. Nothing on any other page, and nothing while no AI
 * that is somewhere else is connected.
 */
export function ReadsHere() {
  const [line, setLine] = useState<string>();
  useEffect(() => {
    void (async () => {
      const settings = await loadAiSettings();
      const ai = await readingAiHere(settings);
      if (!ai) return;
      const tab = await platform().pages.current();
      if (!tab?.url || !/^https?:/.test(tab.url)) return;
      const here = sourceOf({ site: "web", permalink: tab.url });
      if (ai.reads.includes(here.id)) return;
      let count = 0;
      for (const c of await getStorage().listCaptures()) if (!c.user.notForAi && sourceOf(c.source).id === here.id) count++;
      if (count) setLine(notReadHere(ai.name, count, here));
    })().catch(() => undefined);
  }, []);
  if (!line) return null;
  const change = () => {
    void platform().pages.open("/options.html#connect-ai");
    window.close();
  };
  return (
    <div className="follow-here reads-here" role="status" data-testid="reads-here">
      <span>{line}</span>
      <button type="button" className="gk-btn small" onClick={change}>
        Change
      </button>
    </div>
  );
}
