import type { SiteAdapter } from "@gonnakeepthis/core";
import { findComposer, insertIntoComposer } from "./composer";
import { candidateFor, findMedia, originalFromDom } from "./dom";
import { resolveCandidate } from "./resolve";

export { candidateFor, contextFromDom, findMedia, locate, mediaIdFromUrl, originalFromDom, ownerOf, previewToOriginal } from "./dom";
export { acceptedImageTypes, findComposer, insertIntoComposer } from "./composer";
export { parsePermalink } from "./permalink";
export { mergeContext, originalsFromThread, rereadContext, rereadThread, resolveCandidate } from "./resolve";
export * from "./thread";
export * from "./map";
export * from "./video";
export * from "./saved";

export const redditAdapter: SiteAdapter = {
  site: "reddit",
  // Which kinds a comment takes is read from the box itself (Composer.accepts).
  sends: { name: "Reddit", gif: "whole" },
  matches: ["*://*.reddit.com/*"],
  findMedia,
  candidateFor,
  originalGuesses: (candidate) => [originalFromDom(candidate)],
  resolve: (candidate, io) => resolveCandidate(candidate, { fetch: io?.fetch ?? ((...a) => fetch(...a)), pageUrl: location.href }),
  findComposer,
  insertIntoComposer,
};
