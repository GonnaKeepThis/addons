import { VIDEO_HERE_MESSAGE, VIDEO_SCRIPT, type VideoHere } from "./video-take";

interface Api {
  scripting?: { executeScript(options: { target: { tabId: number }; files: string[] }): Promise<unknown> };
  tabs: {
    executeScript?(tabId: number, details: { file: string }): Promise<unknown>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
}

/**
 * Puts the video script into one tab (it guards against a second copy) and
 * asks what it sees. Needs only activeTab: the popup just opened, or a key
 * or menu was pressed for that tab. Undefined when the tab cannot be reached
 * (a browser page, a store page).
 */
export async function videoInTab(api: Api, tab: { id?: number; url?: string } | undefined): Promise<VideoHere | undefined> {
  if (tab?.id === undefined || !/^https?:/.test(tab.url ?? "")) return undefined;
  try {
    if (api.scripting) await api.scripting.executeScript({ target: { tabId: tab.id }, files: [VIDEO_SCRIPT] });
    else if (api.tabs.executeScript) await api.tabs.executeScript(tab.id, { file: VIDEO_SCRIPT });
    else return undefined;
    return (await api.tabs.sendMessage(tab.id, { type: VIDEO_HERE_MESSAGE })) as VideoHere | undefined;
  } catch {
    return undefined;
  }
}
