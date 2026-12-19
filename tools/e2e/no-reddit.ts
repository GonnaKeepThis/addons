import { chromium, type LaunchOptions } from "playwright";

const REDDIT_HOST = /^https?:\/\/([^/]*\.)?(reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)(:\d+)?\//;

/**
 * Loaded first in every browser check (tools/e2e/run.ts): Chromium resolves
 * no Reddit host at all, so a request no check answered (a worker pass, a
 * stray image) fails at once instead of reaching the real Reddit from the
 * address of whoever runs `pnpm land`. Requests a check answers with
 * page.route / context.route never reach the resolver, so the checks' own
 * Reddit pages and JSON still work.
 */
export const NO_REDDIT = "--host-resolver-rules=" + ["reddit.com", "*.reddit.com", "redd.it", "*.redd.it", "*.redditmedia.com", "*.redditstatic.com"].map((h) => `MAP ${h} ~NOTFOUND`).join(", ");

function withRule<T extends LaunchOptions | undefined>(options: T): T {
  return { ...options, args: [...(options?.args ?? []), NO_REDDIT] } as T;
}

const persistent = chromium.launchPersistentContext.bind(chromium);
chromium.launchPersistentContext = async (dir, options) => {
  const context = await persistent(dir, withRule(options));
  await context.route(REDDIT_HOST, (route) => route.abort("namenotresolved"));
  return context;
};
const launch = chromium.launch.bind(chromium);
chromium.launch = (options) => launch(withRule(options));
