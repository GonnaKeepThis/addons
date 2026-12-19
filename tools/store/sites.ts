/**
 * Writes store/sites.json: the sites the store edition offers, browser by
 * browser, from apps/extension/lib/site-list.ts (storeSites()). The store texts
 * are checked against it (`pnpm store:verify`) and the website copies it
 * (its `pnpm upstream`), so the listing, the reviewer notes, the dashboard
 * and gonnakeepthis.dev name the same sites.
 *
 *   pnpm store:sites
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { storeSites } from "../../apps/extension/lib/site-list";

export const SITES_FILE = join(import.meta.dirname, "../../store/sites.json");

/** The file as it should be. */
export const sitesJson = (): string => `${JSON.stringify({ $comment: "Written by pnpm store:sites from apps/extension/lib/site-list.ts. Do not edit.", ...storeSites() }, null, 2)}\n`;

/**
 * Names of sites the add-on has or may have modules for (lib/site-list.ts, offered or not, and the ones planned).
 * Hosts a picture is downloaded from (Imgur, Giphy, Tenor) are not here: the texts may name those.
 */
export const ALIASES: Record<string, string> = { Twitter: "X", WhatsApp: "WhatsApp Web", Telegram: "Telegram Web" };

export const KNOWN_SITE_NAMES = ["Reddit", "Discord", "Bluesky", "X", "Twitter", "WhatsApp", "WhatsApp Web", "Slack", "Telegram", "Telegram Web", "GitHub", "YouTube", "Mastodon", "Threads", "Tumblr", "9GAG"];

if (import.meta.url === `file://${process.argv[1]}`) {
  const want = sitesJson();
  let have = "";
  try {
    have = readFileSync(SITES_FILE, "utf8");
  } catch {}
  if (have === want) console.log("store/sites.json is up to date.");
  else {
    writeFileSync(SITES_FILE, want);
    console.log("store/sites.json written.");
  }
}
