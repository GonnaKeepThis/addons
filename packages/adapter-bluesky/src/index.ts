import type { SiteAdapter } from "@gonnakeepthis/core";
import { findComposer, insertIntoComposer } from "./composer";
import { candidateFor, findMedia, originalFromDom } from "./dom";
import { resolveCandidate } from "./resolve";

export * from "./api";
export * from "./composer";
export * from "./dom";
export { resolveCandidate } from "./resolve";

export const blueskyAdapter: SiteAdapter = {
  site: "bluesky",
  matches: ["*://bsky.app/*"],
  findMedia,
  candidateFor,
  originalGuesses: (candidate) => [originalFromDom(candidate)],
  resolve: (candidate) => resolveCandidate(candidate, { fetch: (...a) => fetch(...a), pageUrl: location.href }),
  // The picker puts the picture into the reply as Bluesky's own paste does.
  findComposer,
  insertIntoComposer,
};
