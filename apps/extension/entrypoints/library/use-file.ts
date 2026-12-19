import { type Capture, loadMedia } from "@gonnakeepthis/core";
import { loadSavingSettings } from "../../lib/saving-settings";
import { shelfStorage } from "./shelf";

/**
 * The file to copy or download: the library's, or for a link-only item the
 * original from its source (kept from now on when Settings say so).
 * Returns an error sentence instead when there is none to be had.
 */
export async function fileForUse(capture: Capture): Promise<{ file: Blob } | { error: string }> {
  const keep = capture.media.stored === "link" && (await loadSavingSettings()).keepWhenUsed;
  const loaded = await loadMedia(shelfStorage(), capture, { keep });
  if (loaded.ok) return { file: loaded.file };
  return { error: loaded.reason === "gone" ? `${loaded.error} Open the thread to look for it.` : loaded.error };
}
