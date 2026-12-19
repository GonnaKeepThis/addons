import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type UserConfig } from "wxt";
import { PUBLIC_GECKO } from "./gecko-ids";
import { createNotices } from "./notices";
import type { ExtrasManifest } from "./lib/extras/types";
import { parkedIn } from "./lib/parked";
import { OPTIONAL_SITES } from "./lib/sites";

// WXT auto-imports (browser, storage, define*) are for this app only. The
// workspace packages are plain TypeScript and must not be rewritten: a
// parameter named `storage` there was being turned into an import of WXT's
// storage module. `exclude` is passed through to unimport's bundler plugin but
// is missing from WXT's type, hence the cast.
const autoImportFilter = {
  exclude: [/[\\/]node_modules[\\/]/, /[\\/]\.git[\\/]/, /[\\/]packages[\\/]/],
};

// Remote storage and AI endpoints are the user's choice; access to the one
// they configure is requested from the settings page, one origin at a time
// (an S3 endpoint, api.anthropic.com, openrouter.ai, a local Ollama...).
// http only for local servers.
const REMOTE_STORAGE_ORIGINS = ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"];


// On-device text reading (lift the text in the editor): tesseract.js's
// worker, its SIMD LSTM core with the WebAssembly inlined, and the English
// model. Shipped inside the extension, since stores forbid remote code.
const require = createRequire(import.meta.url);
const tesseractDir = dirname(require.resolve("tesseract.js/package.json"));
const tesseractCoreDir = dirname(createRequire(join(tesseractDir, "package.json")).resolve("tesseract.js-core/package.json"));
const engDataDir = dirname(require.resolve("@tesseract.js-data/eng/package.json"));
const OCR_ASSETS = [
  { absoluteSrc: join(tesseractDir, "dist/worker.min.js"), relativeDest: "ocr/worker.min.js" },
  // The licences of what the worker bundles, which its first line points to.
  { absoluteSrc: join(tesseractDir, "dist/worker.min.js.LICENSE.txt"), relativeDest: "ocr/worker.min.js.LICENSE.txt" },
  { absoluteSrc: join(tesseractCoreDir, "tesseract-core-simd-lstm.wasm.js"), relativeDest: "ocr/tesseract-core-simd-lstm.wasm.js" },
  { absoluteSrc: join(engDataDir, "4.0.0_best_int/eng.traineddata.gz"), relativeDest: "ocr/eng.traineddata.gz" },
];

// THIRD-PARTY-NOTICES.txt in every build (notices.ts): the packages the bundler
// takes in, plus the ones whose files are copied as they are (the text reader's).
// The project's own LICENSE, once the repository has one, goes in beside it.
const notices = createNotices([tesseractDir, tesseractCoreDir, engDataDir], join(import.meta.dirname, "../../LICENSE"), {
  "tesseract.js": [join(tesseractDir, "dist/worker.min.js.LICENSE.txt")],
});

// Parked features (lib/parked.ts). GONNAKEEPTHIS_UNPARK=all brings them back in this build.
const UNPARK = process.env.GONNAKEEPTHIS_UNPARK ?? "";
// A store build: the zips `pnpm package` makes for the Chrome Web Store and AMO.
const STORE = process.env.GONNAKEEPTHIS_STORE === "1";
/**
 * The add-on's things on web pages hide from the pages' scripts in a store
 * build (lib/page-root.ts). GONNAKEEPTHIS_OPEN_ROOTS=1 leaves them open, for
 * a store build that a tool drives from the page (pnpm store:demo).
 */
const PAGE_ROOT_MODE = STORE && process.env.GONNAKEEPTHIS_OPEN_ROOTS !== "1" ? "closed" : "open";

// Opt-in sites (lib/sites.ts) ask for their own origins when turned on.
// Listed explicitly, although https://*/* covers them, so the manifest says
// which sites the extension can be turned on for. A store build names only
// what it offers (SHOWN_SITES there): a site still being tried offers just
// the picker in its reply boxes, or nothing, so its media hosts stay out.
// Picker-only sites are a Firefox thing (Chrome's picker needs no site
// access: activeTab), so Chrome's store build leaves them out too.
const siteOrigins = (browser: string) => (s: (typeof OPTIONAL_SITES)[number]): readonly string[] => {
  if (!STORE) return s.origins;
  const picker = s.kind === "picker" || (s.trying && s.replies);
  if (s.trying && !s.replies) return [];
  if (picker) return browser === "firefox" ? s.matches : [];
  return s.origins;
};
const optionalOrigins = (browser: string) => [...REMOTE_STORAGE_ORIGINS, ...OPTIONAL_SITES.flatMap(siteOrigins(browser))];
const parked = parkedIn(UNPARK);

// Product name, used in the manifest and the store listings.
const NAME = "GonnaKeepThis";

// A build's extras (lib/extras/types.ts): GONNAKEEPTHIS_EXTRAS names a folder
// whose index.ts takes the place of lib/extras/none.ts, and whose
// manifest.ts, if there is one, adds ids and permissions to the manifest.
const EXTRAS_DIR = process.env.GONNAKEEPTHIS_EXTRAS ? resolve(process.env.GONNAKEEPTHIS_EXTRAS) : undefined;
if (EXTRAS_DIR && !existsSync(join(EXTRAS_DIR, "index.ts"))) throw new Error(`GONNAKEEPTHIS_EXTRAS is ${EXTRAS_DIR}, but there is no index.ts in it.`);
// The workspace packages this add-on is built from. Extras that live in another checkout import them
// by name too, and would get that checkout's copies: two copies of sync, say, and an error class
// from one is not an instance of the other's. Deduped, every import takes this add-on's own.
const OWN_PACKAGES = Object.keys((JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")) as { dependencies?: Record<string, string> }).dependencies ?? {}).filter((n) =>
  n.startsWith("@gonnakeepthis/"),
);
const EXTRAS_MANIFEST: ExtrasManifest | undefined =
  EXTRAS_DIR && existsSync(join(EXTRAS_DIR, "manifest.ts")) ? ((await import(pathToFileURL(join(EXTRAS_DIR, "manifest.ts")).href)) as { default: ExtrasManifest }).default : undefined;

/**
 * Which edition a build is, written beside each browser folder: the public
 * edition (a store build of it is public-store) or one with extras.
 */
type Edition = "public" | "public-store" | "extras";
const EDITION: Edition = EXTRAS_DIR ? "extras" : STORE ? "public-store" : "public";

// Firefox add-on id. A UUID on purpose: AMO ties the id to the listing for
// good, and a name in it could not follow a rename. Only builds that get
// installed carry it (store zips, `pnpm sign:firefox`); every other build is a
// test build with an id of its own. Firefox 161 showed why: removing a
// temporary add-on with the installed copy's id erases the INSTALLED copy's
// library too (tools/firefox/lifecycle.ts). A build with extras may bring
// ids of its own (manifest.ts), so its library never mixes with this one's.
const INSTALLED = STORE || process.env.GONNAKEEPTHIS_INSTALLED === "1";
const geckoIds = (browser: string): { installed: string; test: string } => ({ ...PUBLIC_GECKO, ...EXTRAS_MANIFEST?.(browser).gecko });
const geckoId = (browser: string): string => (INSTALLED ? geckoIds(browser).installed : geckoIds(browser).test);

// Installed builds go to a folder of their own, so a signed or store build
// never lands in the folder Firefox has loaded as a temporary add-on: Reload
// there would switch the add-on's id, and with it the library.
// The public edition builds under .output/public, so it never replaces a
// build with extras that a browser has loaded (Chrome's id for an unpacked
// add-on comes from its folder). GONNAKEEPTHIS_OUT_DIR puts a build elsewhere
// (a scratch build that nobody loads).
const OUT_DIR = process.env.GONNAKEEPTHIS_OUT_DIR ?? `${EXTRAS_DIR ? ".output" : ".output/public"}${INSTALLED ? "/installed" : ""}`;

/**
 * Firefox keeps a library per add-on id. When a build is about to replace a
 * folder that holds another id, Reload in about:debugging would swap one
 * add-on for another: the library seems to vanish, and removing the old one
 * can erase it. Stop and say what to do instead. GONNAKEEPTHIS_NEW_ID=1 goes
 * ahead anyway.
 */
function refuseIdSwitch(outDir: string, id: string) {
  const file = join(outDir, "manifest.json");
  if (process.env.GONNAKEEPTHIS_NEW_ID === "1" || !existsSync(file)) return;
  let was: string | undefined;
  try {
    const old = JSON.parse(readFileSync(file, "utf8")) as { browser_specific_settings?: { gecko?: { id?: string } }; applications?: { gecko?: { id?: string } } };
    was = (old.browser_specific_settings ?? old.applications)?.gecko?.id;
  } catch {
    return;
  }
  if (!was || was === id) return;
  throw new Error(
    [
      `This build would change the Firefox add-on id in ${outDir}`,
      `  from ${was}`,
      `  to   ${id}`,
      "Firefox keeps a separate library for each id. If this folder is loaded in about:debugging,",
      "pressing Reload there would swap in a different add-on with an empty library, and the old",
      "add-on going away can erase the library it had.",
      "",
      "Before going on: make sure the library is synced or copied to its Folder, and do not remove",
      "the old add-on. Then build again with GONNAKEEPTHIS_NEW_ID=1, and in about:debugging use",
      "Load Temporary Add-on for the new build instead of Reload.",
    ].join("\n"),
  );
}

/**
 * The edition a browser folder holds, from the marker beside it. A folder
 * with no marker, or one from before editions had names ("own", "store"),
 * came from a build with extras: that was the only kind there was.
 */
function editionIn(outDir: string): Edition | undefined {
  const marker = `${outDir}.edition`;
  if (existsSync(marker)) {
    const was = readFileSync(marker, "utf8").trim();
    return was === "public" || was === "public-store" ? was : "extras";
  }
  return existsSync(join(outDir, "manifest.json")) ? "extras" : undefined;
}

/**
 * A browser may have this folder loaded. A build of the other edition would
 * swap the add-on under it on the next reload: Chrome keeps the id, which
 * comes from the folder, and the library with it, but the sync settings may
 * point somewhere the other edition can't reach. Stop and say so.
 * GONNAKEEPTHIS_NEW_EDITION=1 goes ahead anyway.
 */
function refuseEditionSwitch(outDir: string) {
  if (process.env.GONNAKEEPTHIS_NEW_EDITION === "1") return;
  const was = editionIn(outDir);
  if (!was || (was === "extras") === (EDITION === "extras")) return;
  throw new Error(
    [
      `${outDir} holds a build of the ${was} edition; this is the ${EDITION} edition.`,
      "A browser that has this folder loaded would get the other edition on its next reload.",
      "Each edition builds into a folder of its own (docs/daily-use.md). If nothing has this folder",
      "loaded, build again with GONNAKEEPTHIS_NEW_EDITION=1.",
    ].join("\n"),
  );
}

/**
 * The background and each page load the extras before anything else. The
 * extras import the public modules; loaded first, they find each of those
 * modules whole. Loaded from the middle of the public modules instead, a
 * module still loading would hand them keys that are not set yet (a feature
 * watching no keys at all). Content scripts never reach the extras, so they
 * stay without them.
 */
const ENTRY_FILE = /[\\/]entrypoints[\\/](?:background\.ts|[^\\/]+[\\/]main\.tsx?)$/;
const PAGE_FILE = /[\\/]entrypoints[\\/][^\\/]+[\\/]main\.tsx?$/;
/**
 * The extras' own stylesheet, if they bring one: style.css in the extras
 * folder. Each page loads it right after the extras, before its own styles.
 * The background never does: WXT loads that script in Node, where a
 * stylesheet cannot be read.
 */
const EXTRAS_STYLE = EXTRAS_DIR && existsSync(join(EXTRAS_DIR, "style.css")) ? join(EXTRAS_DIR, "style.css") : undefined;
function extrasFirst() {
  return {
    name: "gonnakeepthis-extras-first",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      const file = id.split("?")[0]!;
      if (!ENTRY_FILE.test(file)) return undefined;
      const style = EXTRAS_STYLE && PAGE_FILE.test(file) ? `import ${JSON.stringify(EXTRAS_STYLE)}; ` : "";
      return `import "#gk-extras"; ${style}${code}`;
    },
  };
}

/** A command's suggested key on a Mac (see the commands block). */
function macKey(browser: string, key: string): string {
  return browser === "firefox" ? `MacCtrl+Shift+${key}` : `Alt+Shift+${key}`;
}

export default defineConfig({
  outDir: OUT_DIR,
  modules: ["@wxt-dev/module-react"],
  imports: autoImportFilter as UserConfig["imports"],
  // The extras folder takes the place of lib/extras/none.ts (package.json "imports"), in the build and in .wxt/tsconfig.json.
  alias: EXTRAS_DIR ? { "#gk-extras": join(EXTRAS_DIR, "index.ts") } : {},
  vite: () => ({
    // __GK_TEST_ID__: the Firefox id of this edition's test builds, so the library page can tell one (entrypoints/library/App.tsx).
    define: { __GK_UNPARK__: JSON.stringify(UNPARK), __GK_STORE__: JSON.stringify(STORE), __GK_PAGE_ROOT__: JSON.stringify(PAGE_ROOT_MODE), __GK_TEST_ID__: JSON.stringify(geckoIds("firefox").test) },
    // Code in the extras folder resolves its own copies of these from where it lives; one copy each, or React and the stores break.
    // Not dexie: deduped, WXT's load of the background script in Node takes the wrong file of it. Extras reach it through storage-local only.
    ...(EXTRAS_DIR ? { resolve: { dedupe: ["react", "react-dom", "zod", "wxt", ...OWN_PACKAGES] } } : {}),
    plugins: [notices.plugin(), ...(EXTRAS_DIR ? [extrasFirst()] : [])],
  }),
  manifest: ({ browser }) => ({
    name: NAME,
    // A signed daily build carries its own version (tools/firefox/sign.ts).
    ...(process.env.GONNAKEEPTHIS_VERSION ? { version: process.env.GONNAKEEPTHIS_VERSION } : {}),
    // The stores' summary too (store/listing.md, checked by tools/store/verify.ts). Chrome takes 132 characters.
    description: "A reaction GIF and meme picker for every reply box. Keep them from Reddit or any page, find them by the words on the picture.",
    // alarms: wakes the worker for queued AI enrichment. offscreen (Chrome):
    // decodes saved videos into frames, since the service worker has no DOM.
    // activeTab + scripting: the picker shortcut injects the picker into the
    // current tab only, so no site needs a standing permission for it.
    // clipboardWrite: the picker copies the chosen picture.
    // contextMenus: "Keep this" on pictures anywhere; the click grants
    // activeTab for that tab, so it needs no access to every site.
    // identity: "Sign in with OpenRouter" (launchWebAuthFlow); no install warning.
    permissions: [
      "storage",
      "unlimitedStorage",
      "alarms",
      "activeTab",
      "clipboardWrite",
      "contextMenus",
      "identity",
      ...(browser === "firefox" ? [] : ["offscreen", "scripting"]),
    ],
    // Firefox on a Mac: Control+Shift, since Option+Shift+letter types a
    // character in a text box and Firefox's editor eats the press before the
    // command runs. Chrome handles command keys first, so Option stays there.
    commands: {
      "open-picker": {
        suggested_key: { default: "Alt+Shift+K", mac: macKey(browser, "K") },
        description: "Open the picker",
      },
      // On a site whose Keep buttons are hidden it brings them back; elsewhere it flips them on or off.
      "toggle-keep-buttons": {
        suggested_key: { default: "Alt+Shift+H", mac: macKey(browser, "H") },
        description: "Show or hide the Keep buttons over pictures",
      },
      // Keyboard access to the Keep button: Tab to a picture, then this. A
      // browser command, so the page's own keys are never taken.
      // The library beside the page: Firefox's sidebar has its own command name; Chrome's side panel opens from ours.
      ...(browser === "firefox"
        ? { _execute_sidebar_action: { suggested_key: { default: "Alt+Shift+L", mac: macKey(browser, "L") }, description: "Open the library in the sidebar" } }
        : { "open-sidebar": { suggested_key: { default: "Alt+Shift+L", mac: macKey(browser, "L") }, description: "Open the library in the side panel" } }),
      // No suggested key: a browser allows four, and they are taken. It can be given one in the browser's shortcut settings.
      "toggle-thread-map": { description: "Show or hide the map of reactions on a Reddit thread" },
      "keep-focused": {
        suggested_key: { default: "Alt+Shift+S", mac: macKey(browser, "S") },
        description: "Keep the picture you tabbed to or point at",
      },
    },
    // Clicking the toolbar button opens a small search window (entrypoints/popup).
    action: { default_title: NAME },
    // "gk fine" in the address bar searches the library (lib/omnibox.ts). Parked.
    ...(parked.has("omnibox") ? {} : { omnibox: { keyword: "gk" } }),
    // downloads (+ downloads.ui in Chrome, to keep the download bubble quiet):
    // only when the user switches on the folder copy (lib/folder-mirror.ts).
    optional_permissions: browser === "firefox" ? ["downloads"] : ["downloads", "downloads.ui"],
    // Reddit and its media hosts only. Anything else is requested at runtime.
    host_permissions: ["*://*.reddit.com/*", "*://*.redd.it/*"],
    optional_host_permissions: optionalOrigins(browser),
    // Chrome's floor: the side panel opening from a shortcut (sidePanel.open)
    // came in 116, and nothing the add-on uses is newer than that, apart from
    // field-sizing (123), which older ones simply ignore. 120 leaves a margin
    // of a few releases. Reasoned from the code, never tried below the current
    // Chrome; Firefox's floor is below.
    ...(browser === "firefox" ? {} : { minimum_chrome_version: "120" }),
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: geckoId(browser),
              // 140 is the first release with built-in data consent.
              strict_min_version: "140.0",
              // Nothing leaves the browser by default. Turning on AI tagging or
              // remote storage sends saved images and their captured comment
              // text to the endpoint the user chose. Firefox asks for consent
              // then (see lib/permissions.ts). A build's extras may name more.
              data_collection_permissions: {
                required: ["none"],
                optional: [...new Set(["websiteContent", ...(EXTRAS_MANIFEST?.(browser).firefoxData ?? [])])],
              },
            },
            // No gecko_android: the add-on is made for a computer (the picker's
            // shortcut, hover buttons, side panel); AMO would list it for Firefox
            // on phones, where it does not work. tools/store/verify.ts fails if it returns.
          },
        }
      : {}),
  }),
  // `pnpm package` zips each store build into .output/. The Firefox run also
  // writes the sources zip AMO reviewers rebuild from: the whole workspace,
  // since the extension is built from the packages next to it.
  zip: {
    artifactTemplate: "gonnakeepthis-{{version}}-{{browser}}.zip",
    sourcesTemplate: "gonnakeepthis-{{version}}-sources.zip",
    sourcesRoot: "../..",
    excludeSources: [
      "**/node_modules/**",
      "**/.output/**",
      "**/.wxt/**",
      "**/.vitest/**",
      "**/*.tsbuildinfo",
      ".git/**",
      ".gonnakeepthis-profile/**",
      "tools/live/_*",
      // What the browser checks and speed runs leave behind (screenshots,
      // logs with local paths); `pnpm store:rebuild` also fails on any file
      // in the zip git does not track.
      "tools/*/out/**",
      "packages/compat/.eras/**",
      "**/.DS_Store",
      "store/screenshots/**",
      "store/assets/**",
      "store/film/**",
    ],
  },
  hooks: {
    "build:before": (wxt) => {
      refuseEditionSwitch(wxt.config.outDir);
      if (wxt.config.browser === "firefox") refuseIdSwitch(wxt.config.outDir, geckoId(wxt.config.browser));
    },
    "build:publicAssets": (_wxt, files) => {
      files.push(...OCR_ASSETS);
    },
    // MV2 (Firefox) has no optional_host_permissions and WXT drops the key;
    // there, optional host access is listed under optional_permissions.
    "build:manifestGenerated": (wxt, manifest) => {
      // WXT adds the matches of runtime-registered content scripts to the
      // required host permissions. For an opt-in site that grants its origin
      // at install, which defeats the opt-in and makes turning it off fail
      // ("You cannot remove required permissions"). Its origins stay optional.
      const optionalSite = new Set(OPTIONAL_SITES.flatMap((s) => [...s.origins, ...s.matches]));
      const keep = (p: string) => !optionalSite.has(p);
      if (manifest.host_permissions) manifest.host_permissions = manifest.host_permissions.filter(keep);
      if (manifest.permissions) manifest.permissions = manifest.permissions.filter((p) => typeof p !== "string" || keep(p));
      // The on-device text reader is WebAssembly, which extension pages must allow by name.
      const csp = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';";
      if (wxt.config.manifestVersion !== 2) {
        manifest.content_security_policy = { extension_pages: csp };
        return;
      }
      manifest.optional_permissions = [...(manifest.optional_permissions ?? []), ...optionalOrigins(wxt.config.browser)];
      manifest.content_security_policy = csp;
    },
    // Which edition this build is, beside it (not inside the package), for the check above and tools/store/verify.ts.
    "build:done": (wxt) => {
      writeFileSync(`${wxt.config.outDir}.edition`, EDITION);
      // How page-side roots are built (closed for the store; open only for the demo's shots), for tools/store/verify.ts.
      writeFileSync(`${wxt.config.outDir}.roots`, PAGE_ROOT_MODE);
      notices.write(wxt.config.outDir);
    },
  },
});
