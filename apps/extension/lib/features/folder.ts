import { TERMS } from "../../ui/copy";
import { canPickFolder, loadFolderHandle } from "../folder-handle";
import { FOLDER_ACCESS_KEY, FOLDER_FILES_KEY, FOLDER_KEY, type FolderSettings, type MirroredFiles, parseFolderSettings, parseMirroredFiles } from "../folder-mirror";
import type { Platform } from "../platform";
import { defineFeature, type Requirement } from "./define";

/** What this device has for the folder (lib/folder-mirror.ts). */
export interface FolderHere {
  settings: FolderSettings;
  files: MirroredFiles;
  /** Files written and still in use. */
  written: number;
  /** The browser lets the extension write downloads. */
  downloads: boolean;
  /** A folder was picked here (Chrome), and whether it waits for the person's OK to write again. */
  picked: boolean;
  needsAccess: boolean;
  /** This engine can pick a folder (Chrome and Edge on desktop). */
  canPick: boolean;
}

/** Where the files go, in the words the screens use. */
export const folderWhere = (s: FolderSettings) => (s.place === "directory" ? s.directoryName || "the folder" : `Downloads/${s.folder}`);

export const folderFeature = defineFeature<FolderHere>({
  id: "folder",
  title: TERMS.folder,
  icon: "folder",
  section: "folder",
  // Which folder, and whether it is on, is this computer's business: none of it travels.
  stores: [
    { key: FOLDER_KEY, sync: "this-device" },
  ],
  watches: [FOLDER_FILES_KEY, FOLDER_ACCESS_KEY],
  async here(p: Platform) {
    const got = await p.storage.get([FOLDER_KEY, FOLDER_FILES_KEY, FOLDER_ACCESS_KEY]);
    const files = parseMirroredFiles(got[FOLDER_FILES_KEY]);
    const [downloads, handle] = await Promise.all([p.permissions.has({ permissions: ["downloads"] }).catch(() => false), loadFolderHandle()]);
    return {
      settings: parseFolderSettings(got[FOLDER_KEY]),
      files,
      written: Object.values(files).filter((f) => !f.failedAt && !f.goneAt).length,
      downloads,
      picked: !!handle,
      needsAccess: got[FOLDER_ACCESS_KEY] === true,
      canPick: canPickFolder(),
    };
  },
  requires: (h) => (h.settings.place === "directory" ? [{ kind: "folder-access" }] : [{ kind: "permission", permissions: ["downloads"] }]),
  readiness(h) {
    if (!h.settings.enabled) return { state: "off", line: "Off" };
    const line = `${folderWhere(h.settings)} · ${h.written} file${h.written === 1 ? "" : "s"}`;
    const missing: Requirement[] = [];
    if (h.settings.place === "directory" && (!h.picked || h.needsAccess)) missing.push({ kind: "folder-access" });
    if (h.settings.place === "downloads" && !h.downloads) missing.push({ kind: "permission", permissions: ["downloads"] });
    if (!missing.length) return { state: "ready", line };
    return {
      state: "needs-you",
      line,
      missing,
      why: missing[0]!.kind === "folder-access" ? "the folder waits for your OK to write there again" : "the browser hasn't allowed downloads here",
    };
  },
  leaves: () => ({ text: "the files go to a folder on this computer. Nothing is uploaded." }),
  syncRows: () => [],
  commands: [
    { id: "folder", group: "Settings", icon: "folder", label: TERMS.folder, keywords: "files finder downloads whatsapp outside", run: (p) => p.pages.open("/options.html#folder") },
  ],
  e2e: ["folder", "drag"],
});
