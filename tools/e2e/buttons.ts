/**
 * The Keep-button switches in headless Chromium: the x on a Kept sticker
 * takes the picture back out of the library (with Undo) and never hides the
 * buttons, the master switch from the worker turns them off in every open tab, the toolbar menu items
 * exist, and the settings page follows along.
 *
 *   pnpm build && pnpm e2e:buttons
 */
import { chromium, type Page, type Worker } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { E2E_LOOK_KEPT as KEPT, E2E_LOOK_UNKEPT as UNKEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/post-image-funny.html"), "utf8");
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const THREAD = "https://www.reddit.com/r/funny/comments/1y66flm/no_one_love_you/";
const image = gradientPng(320, 240);
/** Reddit's media viewer (reddit.com/media?url=<file>), showing one file outside any post. */
const VIEWED = "https://external-preview.redd.it/4XflIO2RVGFkXJYqAXeauPgm3D7gjYJtmtYFdNYuWO0.gif?auto=webp&s=5d2a";
const VIEWER = "https://www.reddit.com/media?url=";

// The worker's globals, as far as this script uses them.
declare const chrome: {
  contextMenus: { update(id: string, props: object): Promise<void> };
  tabs: { query(q: object): Promise<Array<{ id?: number }>>; sendMessage(id: number, m: object): Promise<unknown> };
  storage: { local: { set(items: object): Promise<void> } };
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

const mounted = (page: Page) => page.evaluate(() => document.querySelector("gonnakeepthis-save") !== null);
const toastTitle = (page: Page) =>
  page.evaluate(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent ?? "");

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url.startsWith(VIEWER))
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><body><header><img src="https://styles.redditmedia.com/t5_1/a.png" width="32" height="32"></header><main><img id="viewer-image" src="${VIEWED}" width="320" height="240"></main></body></html>` });
    if (url === THREAD)
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>t</title></head><body>${fixture}</body></html>` });
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) return route.fulfill({ contentType: "image/png", body: image });
    return route.fulfill({ status: 404, body: "" });
  });

  // Two Reddit tabs: the switch reaches the one in the background too.
  const other = await context.newPage();
  await other.goto(THREAD);
  const page = await context.newPage();
  await page.goto(THREAD);
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);
  await other.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);

  // 1. No x on a picture that is not kept: the x never hides the buttons.
  await page.locator("#post-image").hover();
  await page.locator("gonnakeepthis-save button.keep").waitFor({ state: "visible" });
  await page.locator("gonnakeepthis-save .wrap").hover();
  await page.waitForTimeout(200);
  const x = page.locator("gonnakeepthis-save button.unkeep");
  assert.equal(await x.isVisible(), false, "no x before keeping");

  // 1b. Keep it, then the x on the Kept sticker takes it back out, and Undo puts it back.
  await page.locator("gonnakeepthis-save button.keep").click();
  await page.waitForFunction((kept) => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === kept, KEPT);
  await page.locator("gonnakeepthis-save .wrap").hover();
  await x.waitFor({ state: "visible" });
  assert.equal(await x.getAttribute("title"), "Unkeep");
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(out, "buttons-x.png"), clip: { x: 500, y: 0, width: 780, height: 420 } });
  await x.click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "Keep");
  assert.equal(await toastTitle(page), UNKEPT);
  assert.equal(await mounted(other), true, "the buttons stay on");
  const count = () => worker.evaluate(() => new Promise<number>((done) => {
    const open = indexedDB.open("gonnakeepthis-library");
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction("captures").objectStore("captures").count();
      req.onsuccess = () => done(req.result);
    };
  }));
  assert.equal(await count(), 0, "out of the library");
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, "buttons-unkept-toast.png") });

  // 2. Undo puts it back, and the sticker says Kept again.
  await page.locator("gonnakeepthis-toast button.act").click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent === "Back in your library");
  assert.equal(await count(), 1, "back in the library");
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  await page.locator("#post-image").hover();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "Kept");
  // Out again, so the keyboard step below starts from a picture that is not kept.
  await page.locator("gonnakeepthis-save .wrap").hover();
  await x.click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "Keep");

  // 2b. Keyboard: Tab until the sticker shows for focus, then the shortcut (the
  // worker's message, since headless cannot press browser commands) keeps it.
  // Focus never moves to the sticker.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  let shownByFocus = false;
  for (let i = 0; i < 40 && !shownByFocus; i++) {
    await page.keyboard.press("Tab");
    shownByFocus = await page.evaluate(() => {
      const b = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector<HTMLElement>("button.keep");
      return b?.parentElement?.style.display === "block" && (b.textContent ?? "").includes("·");
    });
  }
  assert.ok(shownByFocus, "Tab reaches a control that shows the sticker");
  const label = await page.locator("gonnakeepthis-save button.keep").textContent();
  // Mac pages name keys with symbols (⌥⇧S), the others in words.
  assert.match(label ?? "", /^Keep · (Alt\+Shift\+S|⌥⇧S)$/);
  const focusedBefore = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80));
  await page.screenshot({ path: join(out, "buttons-keyboard.png"), clip: { x: 0, y: 0, width: 1000, height: 520 } });
  const reply = await worker.evaluate(async (url) => {
    // Headless counts both Reddit tabs as visible, so each answers; the focused one keeps.
    const tabs = await chrome.tabs.query({ url });
    return Promise.all(tabs.map((t) => chrome.tabs.sendMessage(t.id!, { type: "gonnakeepthis/keep-focused" })));
  }, THREAD);
  assert.ok((reply as unknown[]).includes("keeping"), `replies: ${JSON.stringify(reply)}`);
  await page.waitForFunction((kept) => {
    const t = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent;
    return t === kept || t === "In your library";
  }, KEPT);
  assert.equal(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)), focusedBefore, "focus stays where the user put it");

  // 3. The toolbar menu has the switches, and the master switch turns them off.
  await worker.evaluate(async () => {
    await chrome.contextMenus.update("gonnakeepthis-overlay-all", {});
    await chrome.contextMenus.update("gonnakeepthis-overlay-site-reddit", {});
  });
  await worker.evaluate(() => chrome.storage.local.set({ "gonnakeepthis:overlay": { enabled: false, hiddenOn: [] } }));
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save") === null);
  assert.equal(await toastTitle(page), "Keep buttons off everywhere");

  // 4. A reload keeps them off; the settings page shows the state and turns them back on.
  await page.reload();
  await page.waitForTimeout(500);
  assert.equal(await mounted(page), false, "the setting persists");
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#buttons`);
  const master = options.locator("#buttons input[type=checkbox]").first();
  await master.waitFor();
  assert.equal(await master.isChecked(), false);
  await options.locator("#buttons").screenshot({ path: join(out, "buttons-settings-off.png") });
  await master.check();
  await other.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);
  await options.locator("#buttons").screenshot({ path: join(out, "buttons-settings.png") });
  // 5. Reddit's media viewer offers Keep for the file it shows, and Kept once kept.
  const viewer = await context.newPage();
  await viewer.goto(VIEWER + encodeURIComponent(VIEWED));
  await viewer.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);
  await viewer.locator("#viewer-image").hover();
  const viewerKeep = viewer.locator("gonnakeepthis-save button.keep");
  await viewerKeep.waitFor({ state: "visible" });
  await viewerKeep.click();
  // The fixture serves one picture everywhere, and the post's copy is kept by now: Already kept.
  await viewer.waitForFunction((kept) => {
    const t = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent;
    return t === kept || t === "In your library";
  }, KEPT);
  await viewer.mouse.move(0, 0);
  await viewer.waitForTimeout(2000);
  await viewer.locator("#viewer-image").hover();
  await viewer.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "Kept");
  await viewer.screenshot({ path: join(out, "buttons-media-viewer.png"), clip: { x: 0, y: 0, width: 600, height: 320 } });
  console.log("buttons e2e passed; screenshots in", out);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
