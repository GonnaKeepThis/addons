/**
 * Opens a headed browser with the built extension loaded and a profile that
 * persists between runs, so a Reddit login survives restarts.
 *
 *   pnpm live [url]
 *
 * Environment:
 *   GONNAKEEPTHIS_PROFILE   profile directory (default ~/.gonnakeepthis-profile)
 *   GONNAKEEPTHIS_CHANNEL   "chrome" to use the installed Google Chrome. Chrome 137
 *                       and later ignore --load-extension, so the default is
 *                       Playwright's Chrome for Testing, which still honours it.
 *   GONNAKEEPTHIS_CDP_PORT  remote debugging port for live scripts (default 9333)
 */
import { chromium } from "playwright";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { builtExtension } from "../ext-dir";

const extensionDir = builtExtension("chrome");
const profileDir = process.env.GONNAKEEPTHIS_PROFILE ?? join(homedir(), ".gonnakeepthis-profile");
const channel = process.env.GONNAKEEPTHIS_CHANNEL;
const cdpPort = process.env.GONNAKEEPTHIS_CDP_PORT ?? "9333";
const startUrl = process.argv[2] ?? "https://www.reddit.com/";

if (!existsSync(join(extensionDir, "manifest.json"))) {
  console.error(`No extension build in ${extensionDir}. Run pnpm build first.`);
  process.exit(1);
}

// Chrome keeps an unpacked extension's service worker script in the profile
// and, while the extension's version is unchanged, runs that copy after a
// rebuild. Dropping the registrations makes it read the new build. Logins
// (cookies) are unaffected; sites re-register their workers on the next visit.
rmSync(join(profileDir, "Default", "Service Worker"), { recursive: true, force: true });

const context = await chromium.launchPersistentContext(profileDir, {
  headless: false,
  ...(channel ? { channel } : {}),
  viewport: null,
  // Playwright marks the browser as automated by default; sites react to that.
  ignoreDefaultArgs: ["--enable-automation", "--disable-extensions"],
  args: [
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
    `--remote-debugging-port=${cdpPort}`,
    "--disable-blink-features=AutomationControlled",
  ],
});

const worker =
  context.serviceWorkers()[0] ??
  (await context.waitForEvent("serviceworker", { timeout: 10_000 }).catch(() => undefined));
console.log(
  worker
    ? `Extension loaded: ${new URL(worker.url()).host}`
    : "Extension service worker not found; the browser may have ignored --load-extension.",
);
console.log(`Profile: ${profileDir}`);
console.log(`Live scripts can connect at http://127.0.0.1:${cdpPort}`);

const page = context.pages()[0] ?? (await context.newPage());
await page.goto(startUrl);

await new Promise<void>((done) => context.on("close", () => done()));
