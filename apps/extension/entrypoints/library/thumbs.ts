import { shelfStorage } from "./shelf";

/**
 * Thumbnail object URLs for the grid, shared by every card. Requests made in
 * the same tick are read in one IndexedDB transaction, and a URL lives as
 * long as some card shows it plus a short while after (a small pool of
 * recently released ones), so scrolling back or clearing a search does not
 * read again. Thumbnails never change for a given hash, so a cached URL
 * cannot go stale.
 */
type Entry = { url: string; refs: number };

const entries = new Map<string, Entry>();
/** Released entries, oldest first; revoked beyond POOL. */
const idle = new Set<string>();
const POOL = 400;

let queued = new Map<string, Array<(url: string | undefined) => void>>();
let scheduled = false;

function flush() {
  scheduled = false;
  const batch = queued;
  queued = new Map();
  void shelfStorage()
    .getThumbnails([...batch.keys()])
    .catch(() => new Map<string, Blob>())
    .then((blobs) => {
      for (const [hash, waiters] of batch) {
        const blob = blobs.get(hash);
        // A missing thumbnail is not cached: the background pass may make it any moment.
        if (blob && !entries.has(hash)) entries.set(hash, { url: URL.createObjectURL(blob), refs: 0 });
        for (const done of waiters) done(entries.get(hash)?.url);
      }
    });
}

/** Resolves with the URL (undefined when there is no thumbnail) and takes a reference; call the returned release when done. */
export function acquireThumb(hash: string, done: (url: string | undefined) => void): () => void {
  let released = false;
  let counted = false;
  const take = (url: string | undefined) => {
    if (released) return;
    const entry = entries.get(hash);
    if (entry) {
      entry.refs += 1;
      counted = true;
      idle.delete(hash);
    }
    done(url);
  };
  const known = entries.get(hash);
  if (known) take(known.url);
  else {
    const waiters = queued.get(hash) ?? [];
    waiters.push(take);
    queued.set(hash, waiters);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  }
  return () => {
    released = true;
    if (!counted) return;
    const entry = entries.get(hash);
    if (!entry || --entry.refs > 0) return;
    idle.add(hash);
    while (idle.size > POOL) {
      const oldest = idle.values().next().value!;
      idle.delete(oldest);
      const e = entries.get(oldest);
      entries.delete(oldest);
      if (e) URL.revokeObjectURL(e.url);
    }
  };
}

