/**
 * Private windows, the one rule: the add-on runs there only where the person
 * let it (the browser's own switch, off by default), does what it is asked
 * (a keep, a send) and remembers nothing by itself (entrypoints/background.ts
 * fromPrivate, lib/seen/watch.ts).
 *
 * Firefox gives the add-on's own pages in a private window storage of their
 * own, apart from the library (bugzilla 1893821): opened there, the library,
 * Settings or the popup would show an empty library, and whatever was done
 * there would be forgotten when the window closes. So those pages say so and
 * offer a normal window instead. Chrome's add-on pages share the library in
 * every window, so nothing changes there.
 *
 * Where Firefox never remembers history (Settings, Privacy: "Never remember
 * history"), every window is private, the worker's too. The library then
 * works, but the browser may not keep it after it closes: the pages say that,
 * once, and point to a copy.
 */

export const PRIVATE_WHERE_MESSAGE = "gonnakeepthis/private-where";
export const OPEN_NORMAL_MESSAGE = "gonnakeepthis/open-normal";

export type PrivateHere =
  /** A normal window, or a browser that shares the library with private ones. */
  | "normal"
  /** A private window whose pages cannot see the library. */
  | "apart"
  /** Every window private (Firefox never remembers history): the library works, but may not outlive the browser. */
  | "always-private";

interface Env {
  inIncognitoContext?: boolean;
  firefox: boolean;
  /** Whether the worker itself runs private; asked only when this page is. */
  workerPrivate: () => Promise<boolean>;
}

export async function privateHere(env: Env): Promise<PrivateHere> {
  if (!env.firefox || !env.inIncognitoContext) return "normal";
  const worker = await env.workerPrivate().catch(() => false);
  return worker ? "always-private" : "apart";
}

/** This page's answer, from the browser. */
export function privateHereNow(): Promise<PrivateHere> {
  return privateHere({
    inIncognitoContext: (browser as { extension?: { inIncognitoContext?: boolean } }).extension?.inIncognitoContext,
    firefox: /Firefox\//.test(navigator.userAgent),
    workerPrivate: async () => (await browser.runtime.sendMessage({ type: PRIVATE_WHERE_MESSAGE })) === true,
  });
}
