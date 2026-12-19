/**
 * Content scripts for tabs that were open before this copy of the add-on.
 *
 * Chrome runs a content script only in pages loaded after the add-on was
 * installed or updated, and an update cuts the old copy off (its Keep buttons
 * go, see ctx.onInvalidated in each script). So after an install or update
 * every open Reddit tab, and every tab of a site the person turned on, sat
 * there without buttons until reloaded. This puts the scripts back into them.
 *
 * Only where the add-on already holds the site's access (Reddit, and the
 * sites turned on and granted), and only into tabs that finished loading and
 * where no live copy answers (lib/script-here.ts): a page loaded since the
 * install got the script the usual way, and a second copy would replace the
 * buttons under the pointer (WXT stops the older copy when a newer starts).
 */
import { SCRIPT_HERE_MESSAGE } from "./script-here";

export interface ScriptFor {
  /** As in the manifest or the registration: "/content-scripts/reddit.js". */
  file: string;
  matches: readonly string[];
}

export interface ReinjectApi {
  tabs: {
    query(q: { url: string[] }): Promise<Array<{ id?: number; url?: string; discarded?: boolean; status?: string }>>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    /** Firefox MV2. */
    executeScript?(tabId: number, details: { file: string }): Promise<unknown>;
  };
  scripting?: { executeScript(options: { target: { tabId: number }; files: string[] }): Promise<unknown> };
}

/** Puts each script into the open tabs it matches. Returns how many tabs got one. Never throws. */
export async function reinjectOpenTabs(api: ReinjectApi, scripts: readonly ScriptFor[]): Promise<number> {
  let done = 0;
  for (const s of scripts) {
    const tabs = await api.tabs.query({ url: [...s.matches] }).catch(() => []);
    for (const tab of tabs) {
      // A discarded tab loads the page again when it is opened, scripts and all.
      if (tab.id === undefined || tab.discarded) continue;
      // Still loading: the page gets the script as it loads.
      if (tab.status === "loading") continue;
      // A live copy is there already (an install in a tab loaded since, or a quick second start).
      if ((await api.tabs.sendMessage(tab.id, { type: SCRIPT_HERE_MESSAGE, script: s.file }).catch(() => undefined)) === true) continue;
      try {
        if (api.scripting) await api.scripting.executeScript({ target: { tabId: tab.id }, files: [s.file] });
        else if (api.tabs.executeScript) await api.tabs.executeScript(tab.id, { file: s.file });
        else return done;
        done++;
      } catch {
        // A tab still loading, an error page, a page the browser keeps to itself: it gets the script when it loads.
      }
    }
  }
  return done;
}
