import type { PickerSearchResponse } from "./picker/messages";

/**
 * "gk" then a space in the address bar searches the library: the best
 * matches show as suggestions, Enter on one opens it in the library, Enter
 * on the typed words opens the library searching for them.
 */

/** The slice of browser.omnibox both browsers have. */
export interface OmniboxApi {
  omnibox?: {
    setDefaultSuggestion(s: { description: string }): void;
    onInputChanged: { addListener(l: (text: string, suggest: (s: Array<{ content: string; description: string }>) => void) => void): void };
    onInputEntered: { addListener(l: (text: string, disposition: string) => void): void };
  };
  tabs: { create(o: { url: string }): Promise<unknown>; update(o: { url: string }): Promise<unknown> };
  runtime: { getURL(path: string): string; getManifest(): { manifest_version: number } };
}

export const ITEM_PREFIX = "gk-item:";

/** Chrome reads the description as XML (with <match> and <dim>); Firefox shows it as text. */
export function describe(item: { title?: string; place?: string; tags: string[]; animated: boolean }, query: string, xml: boolean): string {
  const esc = (s: string) => (xml ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;") : s);
  const title = item.title?.trim() || item.tags.slice(0, 3).join(", ") || "Reaction";
  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const marked = xml && words.length
    ? esc(title).replace(new RegExp(`(${words.map((w) => esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"), "<match>$1</match>")
    : esc(title);
  const extra = [item.animated ? "GIF" : "", item.place ?? "", item.title ? item.tags.slice(0, 3).join(", ") : ""].filter(Boolean).join(" · ");
  return extra ? `${marked} ${xml ? `<dim>· ${esc(extra)}</dim>` : `· ${extra}`}` : marked;
}

export function libraryUrl(api: Pick<OmniboxApi, "runtime">, text: string): string {
  const t = text.trim();
  if (t.startsWith(ITEM_PREFIX)) return api.runtime.getURL(`/library.html?item=${encodeURIComponent(t.slice(ITEM_PREFIX.length))}`);
  return api.runtime.getURL(`/library.html${t ? `?q=${encodeURIComponent(t)}` : ""}`);
}

export function installOmnibox(api: OmniboxApi, search: (text: string, limit: number) => Promise<PickerSearchResponse>): void {
  const omnibox = api.omnibox;
  if (!omnibox) return;
  // Chrome (MV3) takes markup in descriptions; Firefox (MV2 here) shows text.
  const xml = api.runtime.getManifest().manifest_version === 3;
  omnibox.setDefaultSuggestion({ description: xml ? "Search your GonnaKeepThis library for <match>%s</match>" : "Search your GonnaKeepThis library" });
  let latest = 0;
  omnibox.onInputChanged.addListener((text, suggest) => {
    const mine = ++latest;
    if (!text.trim()) return suggest([]);
    void search(text, 6)
      .then((reply) => {
        if (mine !== latest || !reply.ok) return;
        suggest(reply.items.map((item) => ({ content: `${ITEM_PREFIX}${item.id}`, description: describe(item, text, xml) })));
      })
      .catch(() => undefined);
  });
  omnibox.onInputEntered.addListener((text, disposition) => {
    const url = libraryUrl(api, text);
    void (disposition === "currentTab" ? api.tabs.update({ url }) : api.tabs.create({ url }));
  });
}
