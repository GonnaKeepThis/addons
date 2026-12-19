import type { Capture } from "@gonnakeepthis/core";
import { sendName, stripMetadata } from "@gonnakeepthis/library";
import { shelfStorage } from "./shelf";

/**
 * Dragging a picture out of the library carries the file itself, animation
 * and all, so it can be dropped into a chat, a folder or another app. The
 * clipboard cannot do that: browsers only put a still PNG there.
 *
 * What goes on the drag:
 * - DownloadURL (Chrome): dropping on the desktop, Finder or a native app
 *   writes the original file with its real name. Firefox has no such thing
 *   for pages; its own drag of the playing <img> is what reaches the desktop.
 * - The file itself (DataTransfer.items.add): a web page the picture is
 *   dropped on (WhatsApp Web, Slack, Discord...) gets it as an upload.
 * - For a link-only item not fetched yet: the original's address, which
 *   Chrome downloads on drop and chat sites turn into a link.
 *
 * dragstart is synchronous, so the file is read ahead, when the pointer
 * comes over the card or presses on it.
 */

interface Ready {
  url: string;
  file: File;
}

const FIREFOX = !!import.meta.env?.FIREFOX;
const MAX_READY = 8;
const ready = new Map<string, Ready>();
const pending = new Map<string, Promise<void>>();

/** True while a drag that started in this page is under way, so the library's own drop-to-import ignores it. */
let ownDrag = false;
export const isOwnDrag = () => ownDrag;

const typeOf = (capture: Capture) => capture.media.mimeType || "application/octet-stream";

/** Reads the stored original ahead of a drag. Link-only items are not fetched: hovering is not using. */
export function prepareDrag(capture: Capture): void {
  if (capture.media.stored === "link" || ready.has(capture.id) || pending.has(capture.id)) return;
  const job = shelfStorage()
    .getFile(capture.contentHash)
    // A clean exit: the copy that leaves has a plain name and no metadata; the kept original is not touched.
    .then(async (blob) => blob && stripMetadata(new Uint8Array(await blob.arrayBuffer()), blob.type || typeOf(capture)))
    .catch(() => undefined)
    .then((bytes) => {
      pending.delete(capture.id);
      if (!bytes) return;
      const type = typeOf(capture);
      const file = new File([bytes as BlobPart], sendName(capture), { type });
      ready.set(capture.id, { url: URL.createObjectURL(file), file });
      while (ready.size > MAX_READY) {
        // A drag in progress refreshed its own entry, so the oldest is never it.
        const [oldest, entry] = ready.entries().next().value as [string, Ready];
        URL.revokeObjectURL(entry.url);
        ready.delete(oldest);
      }
    });
  pending.set(capture.id, job);
}

/** Test hook: waits for a prepared file. */
export const whenPrepared = (id: string) => pending.get(id) ?? Promise.resolve();

export type DragOutcome = "file" | "link" | "none";

/**
 * Fills a dragstart's DataTransfer for `capture`. Returns what it carries;
 * "none" means the file is not read yet (the caller cancels the drag).
 */
export function fillDrag(dt: DataTransfer, capture: Capture): DragOutcome {
  const got = ready.get(capture.id);
  // Refresh its place in the LRU.
  if (got) {
    ready.delete(capture.id);
    ready.set(capture.id, got);
  }
  const type = typeOf(capture);
  const name = sendName(capture);
  dt.effectAllowed = "copy";
  // Dragging the playing picture itself, Chrome already put its own copy on
  // the drag, named after the blob: a page would get the file twice. Firefox's
  // own image drag is kept: it is how Firefox hands the file to the desktop.
  if (!FIREFOX) dt.items.clear();
  if (got) {
    // Chrome's "type:name:url" form. Colons in the name would break it, and sendName has none.
    if (!FIREFOX) dt.setData("DownloadURL", `${got.file.type || type}:${name}:${got.url}`);
    try {
      if (!FIREFOX || dt.files.length === 0) dt.items.add(got.file);
    } catch {
      // Some browsers refuse files on an outgoing drag; DownloadURL still works there.
    }
    ownDrag = true;
    return "file";
  }
  if (capture.media.stored === "link" && !capture.media.sourceGoneAt) {
    const url = capture.source.originalMediaUrl;
    if (!FIREFOX) dt.setData("DownloadURL", `${type}:${name}:${url}`);
    dt.setData("text/uri-list", url);
    dt.setData("text/plain", url);
    ownDrag = true;
    return "link";
  }
  return "none";
}

export function endDrag(): void {
  ownDrag = false;
}
