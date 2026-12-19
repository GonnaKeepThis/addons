/**
 * A recorded bit of a video, on its way from the page to the maker: the
 * worker puts it here and opens the maker, which reads it. It stays an hour,
 * so a reload of the maker still finds it, then the next hand-off sweeps it.
 */

const DB = "gonnakeepthis-handoff";
const STORE = "clips";
const STALE_MS = 60 * 60 * 1000;

export interface HandedClip {
  id: string;
  blob: Blob;
  page: string;
  title?: string;
  channel?: string;
  startMs: number;
  endMs: number;
  at: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("could not open the hand-off store"));
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = work(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req ? req.result : undefined);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("hand-off failed"));
        };
      }),
  );
}

export async function handClip(clip: Omit<HandedClip, "id" | "at">, now = Date.now()): Promise<string> {
  const id = crypto.randomUUID();
  await run("readwrite", (store) => {
    store.put({ ...clip, id, at: now });
    // Sweep what was never taken (a maker tab closed while loading).
    const all = store.openCursor();
    all.onsuccess = () => {
      const cursor = all.result;
      if (!cursor) return;
      if ((cursor.value as HandedClip).at < now - STALE_MS) cursor.delete();
      cursor.continue();
    };
  });
  return id;
}

export async function takeClip(id: string): Promise<HandedClip | undefined> {
  // Left in place, so reloading the maker finds it again; the next hand-off sweeps it after an hour.
  return run<HandedClip>("readonly", (store) => store.get(id) as IDBRequest<HandedClip>);
}
