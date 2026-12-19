import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * What the public edition may name: the hosts on this list and its own
 * workspace packages, nothing else. Read by the source check
 * (public-scrub.test.ts) and by the check of the built store packages
 * (tools/store/verify.ts). A new host the code really talks to (a site the
 * Keep buttons learn, an AI provider, a storage service) goes on this list
 * with what it is for; anything else is a mistake.
 */

/** A host and every subdomain of it; "=host" for that host alone. */
const HOSTS: Record<string, readonly string[]> = {
  "the add-on's website (itself, not its subdomains)": ["=gonnakeepthis.dev", "=www.gonnakeepthis.dev"],
  "Reddit, where the add-on has access at install": ["reddit.com", "redd.it", "redditstatic.com", "redditmedia.com", "reddit.onelink.me"],
  "sites the Keep buttons, the picker and the importers know": [
    "bsky.app",
    "x.com",
    "twitter.com",
    "twimg.com",
    "discord.com",
    "discordapp.com",
    "discordapp.net",
    "web.whatsapp.com",
    "web.telegram.org",
    "app.slack.com",
    "mail.google.com",
    "giphy.com",
    "tenor.com",
    "imgur.com",
    "klipy.com",
    "youtube.com",
    "youtu.be",
    "youtube-nocookie.com",
    "vimeo.com",
    "instagram.com",
    "stream.place",
    "knowyourmeme.com",
    "wikidata.org",
    "www.google.com",
  ],
  "AI providers a person brings a key for": [
    "api.anthropic.com",
    "console.anthropic.com",
    "openrouter.ai",
    "api.openai.com",
    "platform.openai.com",
    "generativelanguage.googleapis.com",
    "aistudio.google.com",
    "fal.run",
    "fal.ai",
    "fal.media",
  ],
  "storage a person brings for sync": ["amazonaws.com", "aws.amazon.com", "r2.cloudflarestorage.com", "dash.cloudflare.com", "backblazeb2.com", "backblaze.com"],
  "browsers, their stores and the formats the add-on writes": ["addons.mozilla.org", "chromiumapp.org", "w3.org", "ns.adobe.com", "github.com"],
  "names reserved for examples and tests (RFC 2606, RFC 6761), and a placeholder in comments": ["example", "example.com", "example.org", "example.net", "test", "invalid", "localhost", "local", "endpoint"],
};

/** Hosts that only tests name: a look-alike a check must tell apart from the real one. */
const TEST_HOSTS = ["notreddit.com"];

/** The bundled libraries' own links (their docs, schemas, licences), in built files only. */
export const LIBRARY_HOSTS = ["json-schema.org", "react.dev", "wxt.dev", "rolldown.rs", "opencollective.com", "docs.expo.dev", "cdn.jsdelivr.net", "tinyurl.com", "bit.ly"];

export const ALLOWED_HOSTS: readonly string[] = Object.values(HOSTS).flat();

const under = (host: string, list: readonly string[]) =>
  list.some((h) => (h.startsWith("=") ? host === h.slice(1) : host === h || host.endsWith(`.${h}`)));
const PRIVATE = /^(127\.|10\.|192\.168\.|0\.0\.0\.0$)/;

/** Whether a host may be named: allowed, a test's look-alike, an address on this machine or network, a single label, or a pattern hole. */
export function hostAllowed(raw: string, extra: readonly string[] = []): boolean {
  const host = raw.toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
  if (!host.includes(".") || PRIVATE.test(host)) return true;
  // Templates and wildcards: "{account}.r2.cloudflarestorage.com", "<account-id>.…", "*".
  if (/^[{<*]/.test(host)) return hostAllowed(host.replace(/^[^.]*\./, "x."), extra);
  return under(host, ALLOWED_HOSTS) || under(host, TEST_HOSTS) || under(host, extra);
}

/** Every host after a scheme ("https://host"), as written. */
export const hostsIn = (text: string): string[] => [...text.matchAll(/\bhttps?:\/\/([A-Za-z0-9.*{}<>_-]+)/g)].map((m) => m[1]!);

/** The website's own subdomains: only the site itself is the public edition's. */
const SITE_SUBDOMAIN = /\b(?!www\.)[a-z0-9-]+\.gonnakeepthis\.dev\b/gi;

/** The workspace packages' names (packages/*, apps/*): the only @gonnakeepthis/ packages the public code has. */
export function workspacePackages(root: string): Set<string> {
  const names = new Set<string>();
  for (const dir of ["packages", "apps"]) {
    for (const name of readdirSync(join(root, dir))) {
      try {
        names.add((JSON.parse(readFileSync(join(root, dir, name, "package.json"), "utf8")) as { name: string }).name);
      } catch {}
    }
  }
  return names;
}

/** AI providers' own addresses: their paths say /v1/ too, and they are this list's. */
const PROVIDER_ROUTE = /https?:\/\/(api\.anthropic\.com|openrouter\.ai\/api|api\.openai\.com)\/v1\/[^\s"'`)]*/g;

/**
 * Lines of a public file that name what the public edition doesn't have: a
 * host off the list, a subdomain of the site, a package outside the
 * workspace, a versioned route that is not a listed provider's, or a match
 * for one of `deny` (a list another repository passes in, never kept here).
 */
export function publicHits(file: string, source: string, packages: ReadonlySet<string>, deny: readonly RegExp[] = []): string[] {
  const out: string[] = [];
  source.split("\n").forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    const shown = line.trim().slice(0, 120);
    for (const host of hostsIn(line)) if (!hostAllowed(host)) out.push(`${at} a host not on the list (${host}): ${shown}`);
    for (const m of line.matchAll(SITE_SUBDOMAIN)) out.push(`${at} a subdomain of the site (${m[0]}): ${shown}`);
    for (const m of line.matchAll(/@gonnakeepthis\/([a-z0-9-]+)/g)) if (!packages.has(`@gonnakeepthis/${m[1]}`)) out.push(`${at} a package outside the workspace (@gonnakeepthis/${m[1]}): ${shown}`);
    if (/\/v1\//.test(line.replace(PROVIDER_ROUTE, ""))) out.push(`${at} a versioned route that is not a listed provider's: ${shown}`);
    for (const d of deny) if (d.test(line)) out.push(`${at} matches ${d.source}: ${shown}`);
  });
  return out;
}

/**
 * Patterns another repository asks to keep out, one regular expression per
 * line in the file GONNAKEEPTHIS_DENY names (lines starting with # are
 * notes). The public repository keeps no such list itself.
 */
export function denyList(env: NodeJS.ProcessEnv = process.env): RegExp[] {
  const file = env.GONNAKEEPTHIS_DENY;
  if (!file) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => new RegExp(l, "i"));
}

/**
 * A route path at the start of a string in built code ("/v1/...", `${base}/v1/...`).
 * Not after a letter, digit, + or /, so a provider's full address
 * (api.anthropic.com/v1/...) and base64 inside a bundled file are left out.
 */
export const BUILT_ROUTE = /(?<![A-Za-z0-9+/])\/v1\/[A-Za-z0-9_\-/]*/g;

/**
 * Bare route paths in a built file. The add-on calls the AI providers by
 * their full address (https://api.anthropic.com/v1/messages, which
 * BUILT_ROUTE leaves out), so a bare "/v1/..." can only be some service's.
 */
export function strangeRoutes(built: string): string[] {
  return [...new Set([...built.matchAll(BUILT_ROUTE)].map((m) => m[0]))];
}
