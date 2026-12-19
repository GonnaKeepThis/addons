/** Reddit's content script (entrypoints/reddit.content.ts), declared in the manifest: the one site on from install. */
export const REDDIT_MATCHES = ["*://*.reddit.com/*"] as const;
export const REDDIT_SCRIPT = "/content-scripts/reddit.js";
