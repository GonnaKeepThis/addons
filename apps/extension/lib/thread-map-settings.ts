/**
 * The thread map's switch and words (lib/thread-map.ts draws it), apart from
 * the drawing so the worker and the popup can read them without the page code.
 * Kept in extension storage on this device: no capture schema is touched.
 */

export const THREAD_MAP_KEY = "gonnakeepthis:thread-map";
export const THREAD_MAP_COMMAND = "toggle-thread-map";
/** Asked by the popup of the tab it opened over. */
export const THREAD_MAP_STATUS = "gonnakeepthis/thread-map";

export interface ThreadMapStatus {
  /** Is this page a thread at all? */
  thread: boolean;
  shown: boolean;
  reactions: number;
  loaded: number;
  total?: number;
  closed: number;
}

export interface ThreadMapSettings {
  shown: boolean;
}

export const parseThreadMap = (raw: unknown): ThreadMapSettings => ({ shown: (raw as { shown?: unknown } | null | undefined)?.shown === true });

/** "7 so far", and what the rest of the thread still hides. */
export function mapSummary(map: { reactions: number; loaded: number; total?: number; closed: number }): string {
  const n = map.reactions;
  const found = n === 0 ? "No reactions so far" : n === 1 ? "1 reaction so far" : `${n} reactions so far`;
  const of = map.total && map.total > map.loaded ? `${map.loaded} of ${map.total} comments are in the page` : "";
  const closed = map.closed === 0 ? "" : map.closed === 1 ? "1 branch is still closed" : `${map.closed} branches are still closed`;
  return [found, of, closed].filter(Boolean).join(" · ");
}
