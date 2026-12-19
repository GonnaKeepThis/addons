/**
 * Getting a picked picture out: the clipboard, a download, a drag. Shared by
 * the in-page picker and the popup and sidebar, and free of any UI, so the
 * content script stays small.
 */

export interface PickerClipboard {
  /** Takes a promise so the write starts inside the key press that asked for it. */
  writeImage(png: Promise<Blob>): Promise<void>;
  writeText(text: string): Promise<void>;
  /**
   * Copies a library item's still without the page's help (Firefox: the
   * worker's clipboard API). The page's clipboard needs the key press to be
   * recent, which a failed insert first can outlast.
   */
  copyStill?(id: string): Promise<void>;
}

export function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export const browserClipboard: PickerClipboard = {
  async writeImage(png) {
    let item: ClipboardItem;
    try {
      item = new ClipboardItem({ "image/png": png });
    } catch {
      // Browsers without promise values in ClipboardItem.
      item = new ClipboardItem({ "image/png": await png });
    }
    await navigator.clipboard.write([item]);
  },
  writeText: (text) => navigator.clipboard.writeText(text),
};

export function browserDownload(blob: Blob, name: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  doc.documentElement.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface Preview {
  /** data: URL, so it loads under the site's content security policy. */
  url: string;
  data: string;
  mimeType: string;
  name: string;
}

/** A worker's file answer as a preview, or undefined when it had none. */
export function previewOf(response: { ok: true; data: string; mimeType: string; name: string } | { ok: false } | undefined): Preview | undefined {
  return response?.ok ? { url: `data:${response.mimeType};base64,${response.data}`, data: response.data, mimeType: response.mimeType, name: response.name } : undefined;
}

/** Puts the original on a drag: as a file for pages, and as a download (Chrome) for the desktop and other apps. */
export function fillDrag(dt: DataTransfer, got: Preview): void {
  dt.effectAllowed = "copy";
  const firefox = !!import.meta.env?.FIREFOX;
  // Drop what Chrome put there for the <img>, so a page gets the file once.
  if (!firefox) dt.items.clear();
  if (!firefox) dt.setData("DownloadURL", `${got.mimeType}:${got.name.replaceAll(":", "-")}:${got.url}`);
  try {
    if (!firefox || dt.files.length === 0) dt.items.add(new File([base64ToBlob(got.data, got.mimeType)], got.name, { type: got.mimeType }));
  } catch {
    // Refused by this browser; DownloadURL is still there.
  }
}
