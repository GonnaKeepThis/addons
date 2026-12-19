import { type LibraryChange, LocalStorageProvider } from "@gonnakeepthis/storage-local";

const CHANNEL = "gonnakeepthis-library";

let instance: LocalStorageProvider | undefined;
let channel: BroadcastChannel | undefined;

const getChannel = () => (channel ??= typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(CHANNEL));

/**
 * The library store shared by every extension context. The background
 * worker, the offscreen document and the library page all open the same
 * IndexedDB database; each write is announced to the other contexts.
 */
export function getStorage(): LocalStorageProvider {
  instance ??= new LocalStorageProvider({ onChange: broadcastLibraryChange });
  return instance;
}

/** Tells the other contexts the library (or a shelf's) changed. */
export function broadcastLibraryChange(change: LibraryChange): void {
  getChannel()?.postMessage(change);
  askForSyncSoon();
}

export const SYNC_SOON_MESSAGE = "gonnakeepthis/sync-soon";
let asking: ReturnType<typeof setTimeout> | undefined;

/**
 * Any change made on a page (unkeep, tags, favourite, an edit, an import)
 * should reach the other devices like a keep does. The background may be
 * asleep and a BroadcastChannel doesn't wake it; a message does. The
 * background hears its own changes directly (sync-runner's libraryChangedHere).
 */
function askForSyncSoon(): void {
  const inBackground = typeof window === "undefined" || /background/.test(globalThis.location?.pathname ?? "");
  if (inBackground) return;
  clearTimeout(asking);
  asking = setTimeout(() => {
    try {
      void browser.runtime.sendMessage({ type: SYNC_SOON_MESSAGE }).catch(() => undefined);
    } catch {
      // Not in an extension (a test).
    }
  }, 300);
}

/**
 * Calls `listener` after any context changed the library, this one included
 * (a BroadcastChannel only skips the very object that posted). Listeners
 * should treat a change as "re-read", which is cheap when nothing differs.
 */
export function onLibraryChange(listener: (change: LibraryChange) => void): () => void {
  const ch = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(CHANNEL);
  if (!ch) return () => undefined;
  ch.onmessage = (event: MessageEvent<LibraryChange>) => listener(event.data);
  return () => ch.close();
}
