import { discord } from "@gonnakeepthis/adapter-chat";
import type { SiteAdapter } from "@gonnakeepthis/core";
import { candidateFor, findMedia, originalFromDom, resolveCandidate } from "./dom";

export * from "./dom";

/** Keep buttons on Discord's web app; its reply box is adapter-chat's. */
export const discordAdapter: SiteAdapter = {
  site: "discord",
  ...(discord.sends ? { sends: discord.sends } : {}),
  matches: ["https://discord.com/*"],
  findMedia,
  candidateFor,
  originalGuesses: (candidate) => [originalFromDom(candidate)],
  resolve: async (candidate) => resolveCandidate(candidate, { url: location.href, title: document.title }),
  findComposer: (doc) => discord.findComposer?.(doc),
  insertIntoComposer: (file, composer) => discord.insertIntoComposer(file, composer),
};
