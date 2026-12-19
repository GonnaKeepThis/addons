/**
 * Review shots of the pages outside the library and Control Center, in both
 * looks: welcome, Make (start, editor, text, crop), the result page.
 * Not a check: it only leaves PNGs for the design review.
 *
 *   pnpm build && tsx tools/look-shots.ts [outDir]
 */
import { chromium, type Page } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { builtExtension } from "./ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "tools/e2e/out/look-shots"));
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
const clip = join(root, "tools/e2e/fixtures/zoom.webm");
const only = process.env.ONLY?.split(",");

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-shots-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1360, height: 860 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const base = `chrome-extension://${new URL(worker.url()).host}`;
const setLook = (look: string) => worker.evaluate((l) => chrome.storage.local.set({ look: l }), look);

async function both(page: Page, name: string, full = false) {
  for (const look of ["night", "day"]) {
    await setLook(look);
    await page.waitForFunction((l) => document.documentElement.dataset.theme === l, look);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(out, `${name}-${look}.png`), fullPage: full });
  }
  await setLook("night");
}
const want = (n: string) => !only || only.includes(n);

try {
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", String(e)));
  if (want("welcome")) {
    await page.goto(`${base}/welcome.html`);
    await page.waitForLoadState("networkidle");
    await both(page, "welcome", true);
  }
  if (want("maker")) {
    await page.goto(`${base}/maker.html`);
    await page.waitForLoadState("networkidle");
    await both(page, "maker-0-start");
    await page.goto(`${base}/library.html`);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Import/ }).click();
    const panel = page.getByRole("dialog", { name: "Bring in your memes" });
    await panel.locator("input[multiple]").setInputFiles([clip]);
    await panel.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
    await page.locator(".grid .card").first().waitFor();
    await page.locator(".grid .card .card-open").first().click();
    await page.getByRole("link", { name: "Make", exact: true }).last().click();
    await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
    await page.locator(".film img").first().waitFor({ timeout: 15_000 });
    await page.waitForFunction(() => /KB|MB/.test(document.querySelector(".est b")?.textContent ?? ""), undefined, { timeout: 15_000 });
    await both(page, "maker-1-editor");
    await page.keyboard.press("t");
    await page.keyboard.type("când vine șeful", { delay: 20 });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Sticker/ }).click();
    await page.getByRole("button", { name: "😂" }).click();
    await page.waitForTimeout(300);
    await page.locator(".hit.caption").first().click();
    await both(page, "maker-2-text");
    await page.keyboard.press("Escape");
    await page.locator("details.fine summary").click();
    await page.getByRole("button", { name: /Crop/ }).click();
    await page.getByRole("button", { name: "Square" }).click();
    await both(page, "maker-3-crop");
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: /^Keep/ }).first().click();
    await page.waitForTimeout(4000);
    await both(page, "maker-4-result");
  }
  console.log("shots in", out);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await context.close();
}
