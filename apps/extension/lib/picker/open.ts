/** WXT writes the runtime-registered picker script here. */
export const PICKER_SCRIPT = "/content-scripts/picker.js";
export const PICKER_COMMAND = "open-picker";
/** "Open the reaction picker" in the right-click menu of any text box. */
export const PICKER_MENU = "gonnakeepthis-picker";

interface Menus {
  create(props: { id: string; title: string; contexts: string[]; documentUrlPatterns?: string[] }): unknown;
}

/**
 * The mouse route to the picker, for when the shortcut is not at hand. Call
 * after the keep menus (they remove every item first). Clicking it grants
 * activeTab like the shortcut does.
 */
export function registerPickerMenu(menus: Menus): void {
  menus.create({ id: PICKER_MENU, title: "Open the picker", contexts: ["editable"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
}

interface Tab {
  id?: number;
  url?: string;
}

interface InjectApi {
  scripting?: { executeScript(options: { target: { tabId: number; frameIds?: number[] }; files: string[] }): Promise<unknown> };
  tabs: {
    executeScript?(tabId: number, details: { file: string; frameId?: number }): Promise<unknown>;
    create(options: { url: string }): Promise<unknown>;
  };
  runtime: { getURL(path: string): string };
}

/**
 * Opens (or closes) the picker in the tab. The shortcut grants activeTab, so
 * this works on any ordinary page. Where scripts cannot run (browser pages,
 * the web store, PDFs) the library opens in a new tab instead, unless the
 * tab is a page of ours that opens its own (`ownPage`). From the
 * right-click menu, frameId is the frame whose text box was clicked.
 */
export async function openPickerInTab(
  api: InjectApi,
  tab: Tab | undefined,
  frameId?: number,
  ownPage?: (tabId: number) => Promise<boolean>,
): Promise<"injected" | "page" | "library"> {
  try {
    if (tab?.id === undefined) throw new Error("no tab");
    const inFrame = frameId !== undefined && frameId !== 0;
    if (api.scripting)
      await api.scripting.executeScript({ target: inFrame ? { tabId: tab.id, frameIds: [frameId] } : { tabId: tab.id }, files: [PICKER_SCRIPT] });
    // Firefox MV2.
    else if (api.tabs.executeScript) await api.tabs.executeScript(tab.id, inFrame ? { file: PICKER_SCRIPT, frameId } : { file: PICKER_SCRIPT });
    else throw new Error("no script injection API");
    return "injected";
  } catch (error) {
    // A page of the add-on's own (the welcome page's reply box) holds a picker of its own.
    if (tab?.id !== undefined && ownPage) {
      // Bounded: a page that holds the message without answering must not hold the library back.
      const quiet = new Promise<boolean>((ok) => setTimeout(() => ok(false), 500));
      if (await Promise.race([ownPage(tab.id).catch(() => false), quiet])) return "page";
    }
    console.info("gonnakeepthis: picker not available in this tab, opening the library", error);
    await api.tabs.create({ url: api.runtime.getURL("/library.html") });
    return "library";
  }
}
