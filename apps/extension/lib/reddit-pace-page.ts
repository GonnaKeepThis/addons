/** A Reddit tab or the maker asks the worker for its place in the one line of Reddit reads. */
export const REDDIT_TURN_MESSAGE = "gonnakeepthis/reddit-turn";
/** ... and tells it what Reddit answered (status and the headers about pace). */
export const REDDIT_HEARD_MESSAGE = "gonnakeepthis/reddit-heard";

// Kept apart from reddit-pace.ts so pages and content scripts carry none of the worker's side.
/** Whether an address is a read of reddit.com (any of its subdomains: www, old, new, np). */
export function isRedditRead(input: RequestInfo | URL): boolean {
  try {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return url.hostname === "reddit.com" || url.hostname.endsWith(".reddit.com");
  } catch {
    return false;
  }
}

const PACE_HEADERS = ["retry-after", "x-ratelimit-remaining", "x-ratelimit-reset", "x-ratelimit-used"];

type Turn = { go: true } | { go: false; until: number } | undefined;

interface PageRuntime {
  sendMessage(message: unknown): Promise<unknown>;
}

/**
 * fetch for code outside the worker (the Keep button on a Reddit tab, the
 * context menu's keep, the maker): a read of reddit.com takes its place in the
 * worker's line first (lib/reddit-pace.ts), and its answer goes back to it, so
 * a 429 met here stops the background passes too. The read itself is made
 * here, with this page's cookies.
 *
 * While Reddit has asked everyone to wait longer than a click should, the read
 * is not made: the answer is a 429 of our own, and the Keep falls back to what
 * the page shows. A worker that cannot be reached does not stop the read.
 */
export function pacedRedditFetch(given?: PageRuntime): typeof fetch {
  return async (input, init) => {
    const runtime = given ?? (globalThis as { browser?: { runtime?: PageRuntime } }).browser?.runtime;
    if (!runtime || !isRedditRead(input)) return fetch(input, init);
    const turn = (await Promise.resolve()
      .then(() => runtime.sendMessage({ type: REDDIT_TURN_MESSAGE }))
      .catch(() => undefined)) as Turn;
    if (turn && !turn.go) {
      return new Response(null, { status: 429, statusText: "Reddit asked for a pause", headers: { "retry-after": String(Math.max(1, Math.ceil((turn.until - Date.now()) / 1000))) } });
    }
    const response = await fetch(input, init);
    const headers: Record<string, string> = {};
    for (const name of PACE_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    void Promise.resolve()
      .then(() => runtime.sendMessage({ type: REDDIT_HEARD_MESSAGE, status: response.status, headers }))
      .catch(() => undefined);
    return response;
  };
}
