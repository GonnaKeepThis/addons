import type { KeyValueStore } from "./types";

/**
 * One write of this device's storage at a time.
 *
 * storage.local has no "change this if nobody else did" call, so code that
 * reads a list, changes it and writes it back loses whatever another part of
 * the product wrote in between (the worker and an open page often write the
 * same key at once). Every write therefore waits its turn here, and
 * `update()` holds the turn from its read to its write.
 *
 * In the product's own pages and its worker the turn is a Web Lock, which
 * all of them share (one origin). A content script runs in the web page's
 * origin, where a lock would be the page's, so there the turn is only this
 * script's own; content scripts only write a few whole values of their own.
 * Firefox keeps a private window's extension pages in a partition of their
 * own, locks included: there a page's writes are apart from the worker's
 * again (nothing waits forever, they just lose this protection).
 */
const LOCK = "gonnakeepthis:storage";

type Locks = { request<T>(name: string, run: () => Promise<T>): Promise<T> };

/**
 * The shared lock in the product's own pages and worker; undefined elsewhere.
 * Every browser the add-on supports has Web Locks there (Chrome 69+, Firefox
 * 96+; the manifest asks for Firefox 140): one without them throws rather
 * than write without the turn.
 */
function sharedLocks(): Locks | undefined {
  const g = globalThis as { location?: { protocol?: string }; navigator?: { locks?: Locks } };
  const protocol = g.location?.protocol ?? "";
  if (!/^(chrome|moz|safari-web)-extension:$/.test(protocol)) return undefined;
  if (!g.navigator?.locks) throw new Error("GonnaKeepThis: no Web Locks here, so storage writes can't be kept apart.");
  return g.navigator.locks;
}

let queue: Promise<unknown> = Promise.resolve();

/** Runs `step` when no other storage write of the product is running. */
export function exclusive<T>(step: () => Promise<T>): Promise<T> {
  let locks: Locks | undefined;
  try {
    locks = sharedLocks();
  } catch (error) {
    return Promise.reject(error);
  }
  // A refusal of the lock itself rejects too: never an unlocked write in a page or the worker.
  if (locks) return locks.request(LOCK, step);
  const run = queue.then(step);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * What `change` returns is written, in place of what it was given; undefined
 * writes nothing. It must not wait on anything: the turn is held meanwhile.
 */
export type StorageChangeFn = (current: Record<string, unknown>) => Record<string, unknown> | undefined;

/**
 * `store.update` where it has one; otherwise (a test's plain store) its get
 * then its set. Never wraps that in exclusive(): a set that waits for the
 * turn itself would then wait forever.
 */
export function updateIn(store: Pick<KeyValueStore, "get" | "set"> & { update?: KeyValueStore["update"] }, keys: string | readonly string[], change: StorageChangeFn): Promise<Record<string, unknown>> {
  return store.update ? store.update(keys, change) : updateKeys(store, keys, change);
}

/**
 * Reads `keys`, changes them and writes them back, with `store`'s own get and
 * set. Call it inside exclusive(), with a store whose set does not itself wait
 * for the turn (that would wait forever): the platforms do this for their
 * `update()`, which is what the rest of the product calls.
 */
export async function updateKeys(store: Pick<KeyValueStore, "get" | "set">, keys: string | readonly string[], change: StorageChangeFn): Promise<Record<string, unknown>> {
  // One key is asked for as itself: some stores (tests, older callers) only take a string.
  const got = await store.get(typeof keys === "string" ? keys : [...keys]);
  const writes = change(got);
  if (!writes) return got;
  await store.set(writes);
  return { ...got, ...writes };
}
