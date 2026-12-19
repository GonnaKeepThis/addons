import { useEffect, useState } from "react";
import { FOLDER_FILES_KEY, FOLDER_KEY, FOLDER_SHOW_MESSAGE, parseFolderSettings, parseMirroredFiles, type ShowFolderResult } from "../lib/folder-mirror";
import { platform } from "../lib/platform";

/**
 * The pictures' copies in the folder (Settings, Folder copy), for "Show
 * file": it opens Finder or Explorer at the file, ready to drag into another
 * app with its animation. Returns a lookup by content hash; nothing when
 * the folder copy is off or that file is missing.
 */
export function useFolderFiles(): (contentHash: string) => (() => void) | undefined {
  const [ids, setIds] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    let live = true;
    const read = async () => {
      const got = await platform().storage.get([FOLDER_KEY, FOLDER_FILES_KEY]);
      const next = new Map<string, number>();
      if (parseFolderSettings(got[FOLDER_KEY]).enabled) {
        for (const [hash, entry] of Object.entries(parseMirroredFiles(got[FOLDER_FILES_KEY]))) {
          if (entry.downloadId !== undefined && !entry.failedAt && !entry.goneAt) next.set(hash, entry.downloadId);
        }
      }
      if (live) setIds(next);
    };
    void read().catch(() => undefined);
    const stop = platform().storage.watch([FOLDER_KEY, FOLDER_FILES_KEY], () => void read().catch(() => undefined));
    return () => {
      live = false;
      stop();
    };
  }, []);
  const files = platform().files;
  return (contentHash) => {
    const id = ids.get(contentHash);
    if (id === undefined || !files.downloads()) return undefined;
    // The worker checks the stored download is still this file (Firefox renumbers them each start), writes it again if not, and shows it.
    // Should even that fail, the Downloads folder opens: a click never does nothing.
    return () =>
      void platform()
        .messages.send<ShowFolderResult>({ type: FOLDER_SHOW_MESSAGE, contentHash })
        .then((r) => (r?.ok ? undefined : files.showDownloads()))
        .catch(() => files.showDownloads());
  };
}
