/**
 * Build the extension for one browser and print what to load by hand.
 *
 *   pnpm ff                 Firefox build, then the manifest.json path for
 *                           about:debugging > Load Temporary Add-on
 *   pnpm load:chrome        Chrome build, then the folder for chrome://extensions
 *                           > Load unpacked
 *   tsx tools/load.ts firefox --zip   the store zip instead, path printed too
 *   pnpm daily:chrome       the store edition for Chrome (GONNAKEEPTHIS_STORE=1),
 *                           what the stores get, to live with day to day on a
 *                           release line (docs/release.md); Firefox gets it
 *                           signed instead (pnpm sign:firefox)
 *
 * On a Mac the path also lands on the clipboard. In the file dialog, Cmd+Shift+G
 * opens a "go to path" box to paste it into.
 *
 * After the first load, a rebuild to the same folder only needs Reload
 * (about:debugging) or the reload arrow (chrome://extensions).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildRoot, builtExtension } from "./ext-dir";

const root = join(import.meta.dirname, "..");

const browser = process.argv[2];
const zip = process.argv.includes("--zip");
const store = process.argv.includes("--store");
if (browser !== "firefox" && browser !== "chrome") {
  console.error("Usage: tsx tools/load.ts <firefox|chrome> [--zip | --store]");
  process.exit(1);
}
if (store && process.env.GONNAKEEPTHIS_EXTRAS) {
  console.error("GONNAKEEPTHIS_EXTRAS is set: --store builds the public store edition only. Unset it for this shell.");
  process.exit(1);
}
if (store && browser === "firefox") {
  // A store build carries the store's Firefox id. Loaded as a temporary add-on, removing it
  // (Firefox quitting does it) can erase the library of an installed copy with that id.
  console.error("Firefox lives with the store edition as a signed build: pnpm sign:firefox on the release line (docs/release.md).");
  process.exit(1);
}

const script = `${zip ? "zip" : "build"}${browser === "firefox" ? ":firefox" : ""}`;
const started = Date.now();
// The daily store build gets a folder only it writes, so a store zip or `pnpm package` failing
// halfway never leaves Chrome with a broken folder loaded (Chrome's id comes from the folder).
const DAILY_DIR = ".output/public/daily";
execFileSync("pnpm", ["--filter", "@gonnakeepthis/extension", script], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, ...(store ? { GONNAKEEPTHIS_STORE: "1", GONNAKEEPTHIS_OUT_DIR: DAILY_DIR } : {}) },
});

let path: string;
let how: string;
if (zip) {
  // The newest zip for this browser that this run wrote.
  // Store zips are installed builds, which WXT writes to a folder of their own (wxt.config.ts).
  const zipDir = buildRoot({ installed: true });
  const zips = readdirSync(zipDir)
    .filter((f) => f.endsWith(`-${browser}.zip`))
    .map((f) => join(zipDir, f))
    .filter((f) => statSync(f).mtimeMs >= started - 1000)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!zips[0]) {
    console.error(`\nNo ${browser} zip showed up in ${zipDir}.`);
    process.exit(1);
  }
  path = zips[0];
  how =
    browser === "firefox"
      ? "Firefox: upload it to AMO. Never load it as a temporary add-on: it carries the store's id, and removing a temporary add-on can erase the library of an installed one with that id."
      : "Chrome Web Store: Developer Dashboard > Package > Upload new package.";
} else if (browser === "firefox") {
  path = join(builtExtension("firefox"), "manifest.json");
  how = "Firefox: about:debugging#/runtime/this-firefox > Load Temporary Add-on, pick this file. Next time just press Reload there.";
} else if (store) {
  path = join(root, "apps/extension", DAILY_DIR, "chrome-mv3");
  how =
    "Chrome, the store edition: chrome://extensions > Developer mode on > Load unpacked, pick this folder. Its id comes from the folder, so load it from this checkout only. Next time just press the reload arrow there.";
} else {
  path = builtExtension("chrome");
  how = "Chrome: chrome://extensions > Developer mode on > Load unpacked, pick this folder. Next time just press the reload arrow there.";
}

if (!existsSync(path)) {
  console.error(`\nExpected ${path}, but it is not there.`);
  process.exit(1);
}

let copied = false;
if (process.platform === "darwin") {
  try {
    execFileSync("pbcopy", { input: path });
    copied = true;
  } catch {
    // No clipboard, no problem: the path is printed anyway.
  }
}

console.log(`\n${how}${copied ? " (Path copied; Cmd+Shift+G in the file dialog, then paste.)" : ""}\n`);
console.log(path);
