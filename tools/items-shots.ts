/**
 * Review shots of the library's pane, doors and the "around this" order, and
 * the big view, in Day and Night. Not a check: it only leaves PNGs.
 *
 *   pnpm build && tsx tools/items-shots.ts [outDir]
 */
import { chromium, type Page } from "playwright";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { seedItems } from "./e2e/seed-items";
import { builtExtension } from "./ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
  tabs: { query(q: { url: string }): Promise<Array<{ id: number }>> };
  scripting: { executeScript(o: { target: { tabId: number }; files: string[] }): Promise<unknown> };
};

const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "tools/e2e/out/items-shots"));
mkdirSync(out, { recursive: true });
const PAGE = "https://chat.example/";
// A copy of the build that may run on the test page, since nothing can press the shortcut here.
const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
manifest.host_permissions.push(`${PAGE}*`);
writeFileSync(join(extensionDir, "manifest.json"), JSON.stringify(manifest));
const only = process.env.ONLY?.split(",");
const want = (n: string) => !only || only.includes(n);

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-items-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const base = `chrome-extension://${new URL(worker.url()).host}`;
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
await context.route(PAGE, (route) =>
  route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><title>chat</title><body style="font:15px sans-serif;margin:40px;background:#f4f4f4"><p>the build finally went green</p><textarea id="box" style="width:520px;height:60px"></textarea>`,
  }),
);

const page = await context.newPage();
page.on("pageerror", (e) => console.log("pageerror:", String(e)));
await page.goto(`${base}/library.html`);
await page.waitForLoadState("networkidle");
await page.evaluate(seedItems);

async function look(l: string): Promise<void> {
  await worker.evaluate((x) => chrome.storage.local.set({ look: x }), l);
  await page.waitForFunction((x) => document.documentElement.dataset.theme === x, l);
}
/** Headless Chromium can leave composited entry animations pending; end them so the shot shows the settled page. */
async function settle(): Promise<void> {
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
}
async function fresh(p: Page, url = `${base}/library.html`): Promise<void> {
  await p.goto(url);
  await p.locator(".grid .card").first().waitFor();
  await p.waitForTimeout(900);
}

for (const l of ["day", "night"]) {
  await look(l);
  if (want("pane")) {
    await fresh(page);
    await page.locator(".grid .card .card-open").nth(1).click();
    await page.waitForTimeout(500);
    await settle();
    await page.screenshot({ path: join(out, `pane-${l}.png`) });
  }
  if (want("around")) {
    await fresh(page);
    await page.locator(".grid .card .card-open").nth(1).click();
    await page.keyboard.press(".");
    await page.waitForTimeout(700);
    await settle();
    await page.screenshot({ path: join(out, `around-${l}.png`) });
  }
  if (want("big")) {
    await fresh(page);
    await page.locator(".grid .card .card-open").nth(1).dblclick();
    await page.waitForTimeout(1500);
    await settle();
    await page.screenshot({ path: join(out, `big-${l}.png`) });
  }
  if (want("popup")) {
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 424, height: 564 });
    await popup.goto(`${base}/popup.html`);
    await popup.locator(".finder-grid .tile").first().waitFor();
    await popup.waitForTimeout(600);
    await popup.locator(`.finder-grid .tile:has(img[alt="Green after 40 minutes"])`).first().hover();
    await popup.locator("input[type=search]").focus();
    await popup.keyboard.press("Control+i");
    await popup.locator(".finder-doors .door").first().waitFor();
    await popup.waitForTimeout(400);
    await popup.screenshot({ path: join(out, `popup-peek-${l}.png`) });
    await popup.close();
  }
  if (want("picker")) {
    const chat = await context.newPage();
    await chat.goto(PAGE);
    await chat.focus("#box");
    await worker.evaluate(async (u) => {
      const [tab] = await chrome.tabs.query({ url: u });
      await chrome.scripting.executeScript({ target: { tabId: tab!.id }, files: ["/content-scripts/picker.js"] });
    }, PAGE);
    await chat.waitForTimeout(1200);
    await chat.keyboard.press("ArrowRight");
    await chat.keyboard.press("Control+i");
    await chat.waitForTimeout(900);
    await chat.screenshot({ path: join(out, `picker-peek-${l}.png`) });
    await chat.close();
  }
  if (want("narrow")) {
    await page.setViewportSize({ width: 960, height: 800 });
    await fresh(page);
    await settle();
    await page.screenshot({ path: join(out, `narrow-${l}.png`) });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
}
await context.close();
console.log(`Shots in ${out}`);
