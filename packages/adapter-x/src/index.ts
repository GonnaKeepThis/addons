import { x } from "@gonnakeepthis/adapter-chat";
import type { SiteAdapter } from "@gonnakeepthis/core";
import { candidateFor, findMedia, originalFromDom, resolveCandidate } from "./dom";

export * from "./dom";

/** Keep buttons on X; its reply box is adapter-chat's. */
export const xAdapter: SiteAdapter = {
  site: "x",
  ...(x.sends ? { sends: x.sends } : {}),
  matches: ["https://x.com/*", "https://twitter.com/*"],
  findMedia,
  candidateFor,
  originalGuesses: (candidate) => [originalFromDom(candidate)],
  resolve: async (candidate) => resolveCandidate(candidate, location.href),
  findComposer: (doc) => x.findComposer?.(doc),
  insertIntoComposer: (file, composer) => x.insertIntoComposer(file, composer),
};
