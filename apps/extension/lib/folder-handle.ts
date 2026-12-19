import type { DirectoryLike } from "./folder-mirror";

/**
 * The folder the user picked for the folder copy (Chrome's File System
 * Access). A handle can't go in browser.storage, but IndexedDB keeps it, and
 * every context of the extension shares that database.
 */
const DB = "gonnakeepthis-handles";
const STORE = "handles";
const KEY = "folder";

export type FolderHandle = DirectoryLike & {
  kind: "directory";
  queryPermission?(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "readwrite" }): Promise<PermissionState>;
};

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = op(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export const saveFolderHandle = (handle: FolderHandle) => run("readwrite", (s) => s.put(handle, KEY)).then(() => undefined);
export const loadFolderHandle = () => run<FolderHandle | undefined>("readonly", (s) => s.get(KEY)).catch(() => undefined);
export const clearFolderHandle = () => run("readwrite", (s) => s.delete(KEY)).then(() => undefined);

/** Whether this browser can pick a folder (Chrome and Edge on desktop; not Firefox). */
export const canPickFolder = () => typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

/** Opens the folder picker. Must run inside a click. */
export async function pickFolder(): Promise<FolderHandle | undefined> {
  const picker = (globalThis as unknown as { showDirectoryPicker(o: object): Promise<FolderHandle> }).showDirectoryPicker;
  try {
    return await picker({ id: "gonnakeepthis-folder", mode: "readwrite", startIn: "pictures" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return undefined;
    throw error;
  }
}

/** The picked folder for a pass: "no-access" until the user says yes again. */
export async function folderForPass(): Promise<DirectoryLike | "no-access" | undefined> {
  const handle = await loadFolderHandle();
  if (!handle) return undefined;
  const state = (await handle.queryPermission?.({ mode: "readwrite" }).catch(() => "prompt" as const)) ?? "granted";
  return state === "granted" ? handle : "no-access";
}

/** Asks again for the picked folder. Must run inside a click. */
export async function allowFolderAgain(): Promise<boolean> {
  const handle = await loadFolderHandle();
  if (!handle) return false;
  return ((await handle.requestPermission?.({ mode: "readwrite" }).catch(() => "denied" as const)) ?? "granted") === "granted";
}
