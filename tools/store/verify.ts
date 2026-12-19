/**
 * Checks the store builds `pnpm package` just made (apps/extension/.output/public/installed/
 * chrome-mv3 and firefox-mv2, built with GONNAKEEPTHIS_STORE=1) against what
 * store/privacy-policy.md and the store listings promise:
 *
 * - the public edition's store build (no extras), with no Chrome key and
 *   exactly the public Firefox id (apps/extension/gecko-ids.ts), and closed
 *   page roots (not a GONNAKEEPTHIS_OPEN_ROOTS=1 build for the demo);
 * - at install, access to Reddit and its media hosts only, every other site
 *   optional and asked for when used;
 * - no test hook (__gonnakeepthisKeepClick) in either build;
 * - Firefox: no gecko_android (made for a computer, not listed for phones);
 * - Firefox declares no required data collection, and only website content
 *   as optional (own-bucket sync and AI with the person's own key);
 * - every address in either build is on the public list
 *   (tools/lint/public-names.ts) or a bundled library's, and no file holds
 *   a bare versioned route path: the AI providers are called by their full
 *   address, so a bare route can only be some service's;
 * - with GONNAKEEPTHIS_DENY, no built file matches that file's patterns
 *   (a list another repository keeps, never this one);
 * - a Chrome floor (minimum_chrome_version) in the Chrome build;
 * - THIRD-PARTY-NOTICES.txt in both builds, every package in it under a
 *   licence a store build may ship (apps/extension/notices.ts);
 * - a reason in store/chrome-dashboard.md for every permission either build
 *   asks for, at install or later, and every optional site named there, and
 *   no reason left for a permission neither build has;
 * - the listing's summary is the manifest's description;
 * - the store texts never mention what this edition does not have (accounts,
 *   a server, paid plans), and nothing they show speaks as "we";
 * - the store texts name the sites the store edition offers (store/sites.json,
 *   written from lib/site-list.ts) and no other.
 *
 * Some things only the person submitting can settle: the project's licence,
 * the [PLACEHOLDERS] in the store texts, and the line's next upload version
 * (`pnpm release:version`, from the `v<version>` tags). They are listed as "before
 * submitting" and fail the check only with --submit (`pnpm store:ready`), so
 * a store build can still be made and tried before they are done.
 *
 *   tsx tools/store/verify.ts [--submit]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildRoot } from "../ext-dir";
import { PUBLIC_GECKO } from "../../apps/extension/gecko-ids";
import { licenceAllowed, NOTICES_FILE, OWN_LICENCE_FILE } from "../../apps/extension/notices";
import { isThreePart, nextStoreVersion, uploadedVersions } from "../release/versions";
import { denyList, hostAllowed, hostsIn, LIBRARY_HOSTS, strangeRoutes } from "../lint/public-names";
import { notesFor } from "./notes";
import { ALIASES, KNOWN_SITE_NAMES, SITES_FILE, sitesJson } from "./sites";
import { storeSites } from "../../apps/extension/lib/site-list";

const output = buildRoot({ installed: true });
const INSTALL_HOSTS = ["*://*.reddit.com/*", "*://*.redd.it/*"];
const OPTIONAL_DATA = ["websiteContent"];
const problems: string[] = [];
/** What only the person submitting can settle; fails with --submit. */
const beforeSubmitting: string[] = [];
const submit = process.argv.includes("--submit");
const repo = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(repo, path), "utf8");
const packageVersion = (JSON.parse(read("apps/extension/package.json")) as { version: string }).version;
const dashboard = read("store/chrome-dashboard.md");
/** Permissions with a reason in the dashboard text: each reason's heading is **name** or **name, name** on a line of its own. */
const reasoned = new Set(
  [...dashboard.matchAll(/^\*\*([a-zA-Z.]+(?:, [a-zA-Z.]+)*)\*\*\s*$/gm)].flatMap((m) => m[1]!.split(", ")),
);
const asked = new Set<string>();
/** The listing's summary: the first quoted line under "## Summary". */
const summary = /## Summary[\s\S]*?^> (.+)$/m.exec(read("store/listing.md"))?.[1]?.trim() ?? "";
/** Sites the dashboard gives reasons for asking about later: the headings "**Optional host permissions...: a, b**". */
const dashboardOrigins = new Set(
  dashboard
    .split("\n")
    .filter((l) => l.startsWith("**Optional host permissions"))
    .flatMap((l) => l.slice(l.indexOf(":") + 1).replace(/\*\*\s*$/, "").split(", "))
    .map((o) => o.trim().replace(/\\\*/g, "*")),
);

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

const deny = denyList();

for (const target of ["chrome-mv3", "firefox-mv2"]) {
  const dir = join(output, target);
  const say = (s: string) => problems.push(`${target}: ${s}`);
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  } catch {
    say("no build. Run pnpm package.");
    continue;
  }
  let edition = "";
  try {
    edition = readFileSync(`${dir}.edition`, "utf8").trim();
  } catch {}
  if (edition !== "public-store") say(`built as the ${edition || "unknown"} edition, not the public store edition (GONNAKEEPTHIS_STORE=1, no GONNAKEEPTHIS_EXTRAS)`);
  if (manifest.key) say("carries a Chrome key; a store build gets its id from the store");
  let roots = "";
  try {
    roots = readFileSync(`${dir}.roots`, "utf8").trim();
  } catch {}
  if (roots !== "closed") say(`built with ${roots || "unknown"} page roots, not closed (GONNAKEEPTHIS_OPEN_ROOTS=1 is for the demo's shots only; build again without it)`);

  // What the bundle says: only listed addresses, no route of its own, nothing another repository keeps out.
  for (const file of files(dir)) {
    const text = readFileSync(file, "latin1");
    const name = relative(dir, file);
    // Licence texts name their authors' sites; they are words for people, never code that calls anything.
    if (name === NOTICES_FILE || name === OWN_LICENCE_FILE || /(^|\/)[^/]*\.LICEN[CS]E\.txt$/i.test(name)) continue;
    const strange = new Set(hostsIn(text).filter((h) => !hostAllowed(h, LIBRARY_HOSTS)));
    for (const host of strange) say(`${name} names ${host}, which is not on the public list (tools/lint/public-names.ts)`);
    for (const route of strangeRoutes(text)) say(`${name} has the bare route ${route}: the AI providers are called by their full address`);
    for (const d of deny) if (d.test(text)) say(`${name} matches ${d.source} (GONNAKEEPTHIS_DENY)`);
    // Hooks only the browser checks call (tools/e2e) stay out of what people install.
    if (text.includes("__gonnakeepthisKeepClick")) say(`${name} carries the test hook __gonnakeepthisKeepClick`);
  }

  if (manifest.description !== summary) say(`describes itself as "${String(manifest.description)}", but the listing's summary is "${summary}" (store/listing.md)`);
  if (String(manifest.description).length > 132) say("has a description longer than Chrome's 132 characters");
  if (manifest.version !== packageVersion) say(`has version ${String(manifest.version)}, but apps/extension/package.json says ${packageVersion}`);

  // Third-party notices, and the project's own licence once it has one.
  let notices = "";
  try {
    notices = readFileSync(join(dir, NOTICES_FILE), "utf8");
  } catch {
    say(`has no ${NOTICES_FILE} (apps/extension/notices.ts writes it in every build)`);
  }
  const listed = notices.match(/^- /gm)?.length ?? 0;
  const parsed = [...notices.matchAll(/^- (.+?) \((.+)\)(?: (\S+))?$/gm)];
  for (const m of parsed) if (!licenceAllowed(m[2]!)) say(`ships ${m[1]} under ${m[2]}, which is not on the list a store build may ship (apps/extension/notices.ts)`);
  if (notices && !listed) say(`${NOTICES_FILE} lists no package`);
  if (parsed.length !== listed) say(`${NOTICES_FILE} has ${listed - parsed.length} line(s) in its list this check cannot read`);
  if (!existsSync(join(dir, OWN_LICENCE_FILE)) && target === "chrome-mv3") beforeSubmitting.push("The repository has no LICENSE: pick the add-on's licence and put its text in LICENSE at the root; every build then carries it as LICENSE.txt.");

  const perms = (manifest.permissions as string[] | undefined) ?? [];
  const named = (list: unknown) => ((list as string[] | undefined) ?? []).filter((p) => !p.includes("://") && p !== "<all_urls>");
  for (const p of [...named(manifest.permissions), ...named(manifest.optional_permissions)]) asked.add(p);
  const hosts = target === "chrome-mv3" ? ((manifest.host_permissions as string[] | undefined) ?? []) : perms.filter((p) => p.includes("://"));
  if (JSON.stringify([...hosts].sort()) !== JSON.stringify([...INSTALL_HOSTS].sort())) say(`install-time site access is ${hosts.join(", ") || "none"}, expected Reddit only`);
  if (perms.includes("<all_urls>") || perms.includes("tabs")) say("asks for every site or every tab at install");
  const scripts = (manifest.content_scripts as Array<{ matches: string[] }> | undefined) ?? [];
  for (const s of scripts) for (const m of s.matches) if (!INSTALL_HOSTS.includes(m)) say(`content script on ${m} at install`);

  if (target === "chrome-mv3") {
    if (!manifest.minimum_chrome_version) say("has no minimum_chrome_version");
    // Every site the build may ask for later is named in the dashboard's reasons.
    const later = (manifest.optional_host_permissions as string[] | undefined) ?? [];
    for (const origin of later) if (!dashboardOrigins.has(origin)) say(`may ask for ${origin}, which store/chrome-dashboard.md's optional host permissions do not name`);
    for (const origin of dashboardOrigins) if (!later.includes(origin)) say(`store/chrome-dashboard.md names ${origin}, which this build never asks for`);
  }

  if (target === "firefox-mv2") {
    const gecko = (manifest.browser_specific_settings as { gecko?: { id?: string; data_collection_permissions?: { required?: string[]; optional?: string[] } } } | undefined)?.gecko;
    if (gecko?.id !== PUBLIC_GECKO.installed) say(`carries the Firefox id ${gecko?.id ?? "(none)"}, not the public edition's ${PUBLIC_GECKO.installed}`);
    // Made for a computer: a gecko_android key would list it for Firefox on phones.
    if ((manifest.browser_specific_settings as Record<string, unknown> | undefined)?.gecko_android) say("declares gecko_android: the add-on would be listed for Firefox on phones, where it does not work");
    const dc = gecko?.data_collection_permissions;
    if (JSON.stringify(dc?.required) !== '["none"]') say(`data_collection_permissions.required is ${JSON.stringify(dc?.required)}, expected ["none"]`);
    if (JSON.stringify(dc?.optional) !== JSON.stringify(OPTIONAL_DATA)) say(`data_collection_permissions.optional is ${JSON.stringify(dc?.optional)}, expected ${JSON.stringify(OPTIONAL_DATA)}`);
  }
}

// A reason for every permission asked for, and none for one no build has.
for (const p of asked) if (!reasoned.has(p)) problems.push(`store/chrome-dashboard.md gives no reason for the permission ${p} (a line **${p}** and the reason under it)`);
for (const p of reasoned) if (!asked.has(p)) problems.push(`store/chrome-dashboard.md gives a reason for ${p}, which neither build asks for`);

// The store texts: free edition only, no "we", placeholders only the submitter can fill.
const STORE_TEXTS = ["store/listing.md", "store/privacy-policy.md", "store/chrome-dashboard.md", "store/amo-reviewer-notes.md"];
const ACCOUNT_WORDS =
  /\b(passkeys?|invites?|invite codes?|invitees?|packs?|public links?|hosted (sync|storage|AI)|subscriptions?|premium|paid plans?|trial|GonnaKeepThis (account|Cloud|AI)|sign[- ]in to GonnaKeepThis)\b/gi;
for (const file of STORE_TEXTS) {
  const text = read(file);
  for (const m of new Set([...text.matchAll(ACCOUNT_WORDS)].map((x) => x[0]))) problems.push(`${file} mentions "${m}", which the public edition does not have`);
  for (const m of new Set([...text.matchAll(/\[[A-Z][A-Z_]{3,}\]|\b(TODO|TBD|FIXME|XXX)\b/g)].map((x) => x[0]))) beforeSubmitting.push(`${file}: fill ${m}`);
  // What a reader of the store sees: quoted text everywhere, and the whole policy.
  const shown = file === "store/privacy-policy.md" ? text : text.split("\n").filter((l) => l.startsWith(">")).join("\n");
  for (const m of new Set([...shown.matchAll(/\b(we|we're|we've|we'll|our|ours|us)\b/gi)].map((x) => x[1]!.toLowerCase())))
    problems.push(`${file} says "${m}" in text the store shows; the add-on speaks without a "we"`);
}

// Sites: the texts name what the store edition offers (store/sites.json, from lib/site-list.ts), and nothing else.
let sitesFile = "";
try {
  sitesFile = readFileSync(SITES_FILE, "utf8");
} catch {}
if (sitesFile !== sitesJson()) problems.push("store/sites.json is behind apps/extension/lib/site-list.ts: run pnpm store:sites and commit it");
const offer = storeSites();
/** Site names in a text: any case, but X and Threads only as a capital X standing alone (not "X-Frame", "Mac OS X"), and never an app named for its exports ("Telegram Desktop"). */
const siteNames = (text: string) => {
  const plain = text.replace(/Telegram Desktop/g, "").replace(/Mac OS X/g, "");
  // "threads" and "x" are ordinary words too: those two only as the site writes its name.
  const exact = ["X", "Threads"];
  const words = KNOWN_SITE_NAMES.filter((n) => !exact.includes(n)).map((n) => n.replace(/ /g, "\\s+"));
  const found = [...plain.matchAll(new RegExp(`\\b(${words.join("|")})\\b`, "gi"))].map((m) => m[1]!.replace(/\s+/g, " "));
  const canonical = (n: string) => KNOWN_SITE_NAMES.find((k) => k.toLowerCase() === n.toLowerCase()) ?? n;
  const names = found.map(canonical);
  if (/(^|[\s(,])X(?=[\s),.;:]|$)/m.test(plain)) names.push("X");
  if (/\bThreads\b/.test(plain)) names.push("Threads");
  return new Set(names.map((n) => ALIASES[n] ?? n));
};
// The release notes (this line's section of CHANGELOG.md) are store text too.
const notes = notesFor(read("CHANGELOG.md"), packageVersion) ?? "";
for (const m of new Set([...notes.matchAll(ACCOUNT_WORDS)].map((x) => x[0]))) problems.push(`CHANGELOG.md (this line's release notes) mentions "${m}", which the public edition does not have`);
for (const m of new Set([...notes.matchAll(/\b(we|we're|we've|we'll|our|ours|us)\b/gi)].map((x) => x[1]!.toLowerCase()))) problems.push(`CHANGELOG.md (this line's release notes) says "${m}"; the add-on speaks without a "we"`);
for (const name of siteNames(notes)) if (!offer.named.includes(name)) problems.push(`CHANGELOG.md (this line's release notes) names ${name}, which the store edition does not offer (store/sites.json)`);
for (const file of STORE_TEXTS) for (const name of siteNames(read(file))) if (!offer.named.includes(name)) problems.push(`${file} names ${name}, which the store edition does not offer (store/sites.json)`);
const needs: Record<string, string[]> = {
  "store/listing.md": [...offer.always, ...offer.keepOptIn],
  "store/amo-reviewer-notes.md": [...offer.always, ...offer.keepOptIn, ...offer.pickerShortcutFirefox],
  "store/privacy-policy.md": [...offer.always, ...offer.keepOptIn, ...offer.pickerShortcutFirefox],
};
for (const [file, names] of Object.entries(needs)) {
  const have = siteNames(read(file));
  for (const name of names) if (!have.has(name)) problems.push(`${file} does not name ${name}, which the store edition offers (store/sites.json)`);
}

// Release notes come from CHANGELOG.md's section for this line (pnpm store:notes).
if (!notesFor(read("CHANGELOG.md"), packageVersion)) beforeSubmitting.push(`CHANGELOG.md has no section for ${packageVersion.split(".").slice(0, 2).join(".")}: the store release notes are written from it (pnpm store:notes).`);

// Versions: three parts, counted plainly, never one a store already has.
if (!isThreePart(packageVersion)) problems.push(`apps/extension/package.json has version ${packageVersion}; a store version has three parts (docs/release.md)`);
// Store versions count plainly; the `v<version>` tags say what the stores already have (fetch tags first).
const uploaded = uploadedVersions(repo);
if (isThreePart(packageVersion) && uploaded.includes(packageVersion))
  beforeSubmitting.push(`Version ${packageVersion} is already in the stores (tag v${packageVersion}): run pnpm release:version on the release line and commit it.`);
else if (isThreePart(packageVersion) && packageVersion !== nextStoreVersion(packageVersion, uploaded))
  beforeSubmitting.push(`Version ${packageVersion} skips ${nextStoreVersion(packageVersion, uploaded)}, the next upload on this line: run pnpm release:version and commit it.`);

if (problems.length) {
  console.error(`Store builds do not match the store promises:\n${problems.map((p) => `  ✗ ${p}`).join("\n")}`);
}
if (beforeSubmitting.length) {
  const say = submit ? console.error : console.log;
  say(`\nBefore submitting${submit ? "" : " (pnpm store:ready fails until these are done)"}:\n${beforeSubmitting.map((p) => `  ${submit ? "✗" : "○"} ${p}`).join("\n")}`);
}
if (problems.length || (submit && beforeSubmitting.length)) process.exit(1);
console.log(
  `\nStore builds: the public edition with its own ids, Reddit only at install, Firefox data declaration as promised, only listed addresses and no route of its own inside, notices and permission reasons in place.${submit ? " Ready to submit." : ""}`,
);
