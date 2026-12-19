/**
 * Tabs open from before an update get their Keep buttons back without a
 * reload (lib/reinject.ts). An update cuts the old content script off; the
 * worker of the new copy puts the script back into open Reddit tabs.
 *
 *   pnpm build && pnpm e2e open-tabs
 */
import { chromium, type Page } from "playwright";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/post-image-funny.html"), "utf8");
const THREAD = "https://www.reddit.com/r/funny/comments/1y66flm/no_one_love_you/";
const image = gradientPng(320, 240);


const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
const stickers = (page: Page) => page.evaluate(() => document.querySelectorAll("gonnakeepthis-save").length);

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>t</title></head><body>${fixture}</body></html>` });
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) return route.fulfill({ contentType: "image/png", body: image });
    return route.fulfill({ status: 404, body: "" });
  });
  const page = await context.newPage();
  await page.goto(THREAD);
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);

  // The button the old copy put there, to tell it from the new copy's.
  await page.evaluate(() => document.querySelector("gonnakeepthis-save")?.setAttribute("data-e2e-old", ""));

  // 1. The add-on updates while the tab stays open: the extensions page's Reload (onInstalled says "update").
  // A copy loaded from the command line stays off after it here until turned on again. No fixed waits:
  // under load the reload takes longer, so it turns the copy on until its new worker is there.
  const id = new URL(worker.url()).host;
  const extensions = await context.newPage();
  await extensions.goto("chrome://extensions/");
  const newWorker = context.waitForEvent("serviceworker", { predicate: (w) => w.url().startsWith(`chrome-extension://${id}/`) && w !== worker, timeout: 20_000 });
  await extensions.evaluate((extId) => (globalThis as any).chrome.developerPrivate.reload(extId, { failQuietly: true }), id);
  let started = false;
  void newWorker.then(() => (started = true), () => undefined);
  for (const t0 = Date.now(); !started && Date.now() - t0 < 20_000; ) {
    await extensions.evaluate((extId) => new Promise((done) => (globalThis as any).chrome.management.setEnabled(extId, true, done)), id);
    await extensions.waitForTimeout(250);
  }
  await newWorker;
  await extensions.close();

  // 2. The new copy's button is there, once (the old one gone), and it keeps.
  await page.waitForFunction(
    () => {
      const all = document.querySelectorAll("gonnakeepthis-save");
      return all.length === 1 && !all[0]!.hasAttribute("data-e2e-old");
    },
    undefined,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(500);
  assert.equal(await stickers(page), 1, "one Keep button, not the old one beside the new");
  await page.locator("#post-image").hover();
  await page.locator("gonnakeepthis-save button.keep").waitFor({ state: "visible" });
  await page.locator("gonnakeepthis-save button.keep").click();
  await page.waitForFunction((kept) => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === kept, KEPT, { timeout: 10_000 });
  console.log("open-tabs: an open Reddit tab keeps again after an update, without a reload");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
