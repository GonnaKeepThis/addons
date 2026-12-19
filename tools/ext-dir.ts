/**
 * Where the built add-on is, for every tool that loads or packs it.
 *
 * The public edition builds into apps/extension/.output/public, a build with
 * extras (GONNAKEEPTHIS_EXTRAS) into apps/extension/.output, as
 * apps/extension/wxt.config.ts decides. GONNAKEEPTHIS_EXT_DIR names another
 * folder holding chrome-mv3 and firefox-mv2, for a build made elsewhere.
 */
import { join, resolve } from "node:path";

const extension = join(import.meta.dirname, "../apps/extension");

const FOLDER = { chrome: "chrome-mv3", firefox: "firefox-mv2" } as const;

/** The folder holding the browser folders; `installed` for signed and store builds. */
export function buildRoot({ installed = false } = {}): string {
  const base = process.env.GONNAKEEPTHIS_EXT_DIR
    ? resolve(process.env.GONNAKEEPTHIS_EXT_DIR)
    : join(extension, process.env.GONNAKEEPTHIS_EXTRAS ? ".output" : ".output/public");
  return installed ? join(base, "installed") : base;
}

/** The built add-on for one browser: the folder to load unpacked, or to copy for a test profile. */
export function builtExtension(browser: keyof typeof FOLDER = "chrome", opts: { installed?: boolean } = {}): string {
  return join(buildRoot(opts), FOLDER[browser]);
}
