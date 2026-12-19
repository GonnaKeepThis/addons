/**
 * The background worker's one message entry point. Each message type is a
 * route that says who may send it and how to validate it, so a new feature
 * adds a route instead of another `if` in background.ts, and nothing reaches
 * a handler unchecked.
 *
 * Content scripts run inside web pages. A compromised page cannot send
 * extension messages itself, but a content script is still the least trusted
 * sender: routes that touch settings, the AI queue or bulk work accept
 * extension pages only.
 */

export type SenderKind = "extension-page" | "content-script";

export interface Sender {
  id?: string;
  url?: string;
  tab?: unknown;
}

export interface Route<Req = unknown> {
  /** Who may send it. */
  from: readonly SenderKind[];
  /** Validates the message; throw (e.g. a Zod parse) to reject it. Defaults to accepting as-is. */
  parse?: (message: unknown) => Req;
  handle: (request: Req, sender: Sender) => unknown;
}

export type Routes = Record<string, Route<never>>;

/** A route with its request type inferred from `parse`. */
export const route = <Req>(r: Route<Req>): Route<never> => r as unknown as Route<never>;

export interface RouterOptions {
  /** This extension's id (browser.runtime.id). */
  extensionId: string;
  /** This extension's base URL (browser.runtime.getURL("/")). */
  extensionUrl: string;
  onRejected?: (type: string, reason: string) => void;
}

export function senderKind(sender: Sender, options: RouterOptions): SenderKind | undefined {
  if (sender.id !== options.extensionId) return undefined;
  if (sender.url?.startsWith(options.extensionUrl)) return "extension-page";
  return sender.tab ? "content-script" : undefined;
}

/**
 * Returns an onMessage listener. It answers only the types it has routes
 * for and returns undefined for everything else, so other listeners (the
 * offscreen document's) still get theirs.
 */
export function createRouter(routes: Routes, options: RouterOptions) {
  return (message: unknown, sender: Sender): Promise<unknown> | undefined => {
    const type = (message as { type?: unknown } | null)?.type;
    if (typeof type !== "string" || !Object.hasOwn(routes, type)) return undefined;
    const r = routes[type] as unknown as Route<unknown>;
    const kind = senderKind(sender, options);
    if (!kind || !r.from.includes(kind)) {
      options.onRejected?.(type, `sender not allowed (${kind ?? "unknown"})`);
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    let request: unknown;
    try {
      request = r.parse ? r.parse(message) : message;
    } catch (error) {
      options.onRejected?.(type, error instanceof Error ? error.message : String(error));
      return Promise.resolve({ ok: false, error: "invalid request" });
    }
    return Promise.resolve().then(() => r.handle(request, sender));
  };
}
