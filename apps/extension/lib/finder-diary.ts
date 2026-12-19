import { type DiaryEntry, wordCount } from "@gonnakeepthis/library";
import { z } from "zod";

/**
 * The toolbar popup and the sidebar (ui/Finder.tsx) in the usage diary: one
 * "finder" event when one opens and one when it closes. A popup can be
 * closed at any moment, too fast for a message of its own, so it keeps a
 * port open to the worker and sends its tally as it changes; the worker
 * writes the close when the port drops.
 */
export const FINDER_PORT = "gonnakeepthis/finder";

export const FinderTally = z.object({
  surface: z.enum(["popup", "sidebar"]),
  /** When it opened (ms since epoch), so a reconnect after the worker slept keeps the session's length. */
  openedAt: z.number().int().nonnegative(),
  host: z.string().max(80).optional(),
  searches: z.number().int().nonnegative().max(100_000),
  typed: z.boolean(),
  words: z.number().int().nonnegative().max(1000),
  picks: z.number().int().nonnegative().max(100_000),
  /** Sent again after the worker restarted: the open was already written. */
  resumed: z.boolean().optional(),
});
export type FinderTally = z.infer<typeof FinderTally>;

const cleanHost = (host: string | undefined) => host?.replace(/^www\./, "").slice(0, 80) || undefined;

export function finderOpen(tally: FinderTally): DiaryEntry {
  const host = cleanHost(tally.host);
  return { kind: "finder", surface: tally.surface, phase: "open", ...(host ? { host } : {}) };
}

export function finderClose(tally: FinderTally, now: Date): DiaryEntry {
  const host = cleanHost(tally.host);
  return {
    kind: "finder",
    surface: tally.surface,
    phase: "close",
    ...(host ? { host } : {}),
    ms: Math.max(0, now.getTime() - tally.openedAt),
    searches: tally.searches,
    typed: tally.typed,
    words: tally.words,
    picks: tally.picks,
  };
}

/** A search the finder ran, added to its tally. Only typed searches count. */
export function tallySearch(tally: FinderTally, text: string): FinderTally {
  const words = wordCount(text);
  if (!words) return tally;
  return { ...tally, searches: tally.searches + 1, typed: true, words };
}

interface Port {
  name: string;
  sender?: { url?: string; tab?: unknown };
  onMessage: { addListener(fn: (message: unknown) => void): void };
  onDisconnect: { addListener(fn: () => void): void };
}

/**
 * The worker's side: one port per open popup or sidebar. Only the
 * extension's own pages may open one.
 */
export function watchFinders(
  onConnect: { addListener(fn: (port: Port) => void): void },
  extensionUrl: string,
  record: (entry: DiaryEntry) => Promise<void>,
  now: () => Date = () => new Date(),
): void {
  onConnect.addListener((port) => {
    if (port.name !== FINDER_PORT) return;
    // A web page's content script reports the page's address: only extension pages pass.
    if (!port.sender?.url?.startsWith(extensionUrl)) return;
    let last: FinderTally | undefined;
    port.onMessage.addListener((message) => {
      const parsed = FinderTally.safeParse(message);
      if (!parsed.success) return;
      if (!last && !parsed.data.resumed) void record(finderOpen(parsed.data));
      last = parsed.data;
    });
    port.onDisconnect.addListener(() => {
      if (last) void record(finderClose(last, now()));
    });
  });
}
