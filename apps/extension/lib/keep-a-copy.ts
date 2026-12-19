import { FOLDER_KEY, folderPermissions, parseFolderSettings } from "./folder-mirror";
import { platform } from "./platform";
import { loadSettings as loadSyncSettings } from "./remote-settings";

/**
 * "Keep a copy": Folder on, in Downloads/GonnaKeepThis, in one tap. The
 * pictures and library.json land there, so removing the extension, resetting
 * the browser or a new computer never costs the library (it comes back with
 * Import, from that folder). Call it straight from the click: the browser
 * asks for the downloads permission only inside one.
 */
export function keepACopy(): Promise<"on" | "refused"> {
  const p = platform();
  return p.permissions.request({ permissions: folderPermissions(p.family === "firefox") }).then(async (ok) => {
    if (!ok) return "refused";
    await p.storage.update(FOLDER_KEY, (got) => ({ [FOLDER_KEY]: { ...parseFolderSettings(got[FOLDER_KEY]), enabled: true, place: "downloads" } }));
    return "on";
  });
}

/** Whether the library lives somewhere besides this browser: Folder or sync is on. */
export async function libraryIsSafe(): Promise<boolean> {
  const got = await platform().storage.get(FOLDER_KEY);
  const sync = await loadSyncSettings().catch(() => undefined);
  return !!sync?.enabled || parseFolderSettings(got[FOLDER_KEY]).enabled;
}

/**
 * The library's note ("25 pictures, only on this device"), answered "Not
 * now" on this device: the library's size then. Builds before 0.4 stored
 * true (answered at 25 or more).
 */
export const COPY_NOTE_KEY = "gonnakeepthis:copy-note-seen";
/** Sizes at which the note shows, each once: enough that losing them would hurt, then more so. */
export const COPY_NOTE_AT = [25, 100, 500] as const;

/** Whether the note is due at this library size, given what is stored under COPY_NOTE_KEY. */
export function copyNoteDue(count: number, answered: unknown): boolean {
  const at = answered === true ? COPY_NOTE_AT[0] : typeof answered === "number" && Number.isFinite(answered) ? answered : 0;
  const next = COPY_NOTE_AT.find((step) => step > at);
  return next !== undefined && count >= next;
}
