/**
 * For the extras' own tests only, never their code: the add-on's checks,
 * run over their files. Kept apart from ./api.ts because it loads TypeScript.
 */
export { type Allowed, bannedHits, walk } from "../../ui/copy-check";
export { type Banned, BANNED } from "../../ui/copy";

// How the add-on reads an AI connection the extras bring, for their tests of it.
export { aiCards, aiFeatures, factsOfSettings, pictureProviders, providerOf, taggerOf, taggingCardOf, taggingReadiness } from "../ai-features";
export { resolve } from "../ai-core/resolve";
export { explainAiError } from "../credentials";
export { aiLeaves } from "../features/ai";
export { migrateAiStore } from "../ai-settings";
// A platform held in memory, and the browser's own storage behind the add-on's platform, for tests of writes that race.
export { memoryPlatform } from "../platform/memory";
export { webExtensionPlatform } from "../platform/web-extension";
