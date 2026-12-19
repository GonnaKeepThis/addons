/**
 * Settings' "Where your stuff lives" map in headless Chromium: the What
 * happened list, its Show link opening the library on exactly those
 * pictures, and Check everything.
 *
 *   pnpm build && pnpm e2e:map
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-map-"));
const names = [0, 1, 2, 3].map((i) => {
  const name = `pic-${i}.png`;
  writeFileSync(join(pile, name), gradientPng(300 + i * 40, 300));
  return name;
});

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1000, height: 1300 },
  deviceScaleFactor: Number(process.env.SCALE ?? 1),
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${base}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles(names.map((n) => join(pile, n)));
  await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.locator(".grid .card img").nth(names.length - 1).waitFor({ timeout: 15_000 });

  // Two of them "arrived from the other browser" yesterday evening.
  const ids = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".grid .card")].map((c) => c.dataset.id!));
  const yesterday = new Date(Date.now() - 86_400_000);
  yesterday.setHours(18, 40);
  await page.evaluate(
    ([arrived, kept, at]) =>
      chrome.storage.local.set({
        "gonnakeepthis:activity": [
          { id: "k1", at: new Date().toISOString(), kind: "kept", count: 1, ids: kept, site: "reddit.com" },
          { id: "a1", at, kind: "arrived", count: arrived.length, ids: arrived },
          { id: "r1", at, kind: "removed", count: 2, ids: ["gone1", "gone2"] },
        ],
      }),
    [ids.slice(0, 2), ids.slice(2, 3), yesterday.toISOString()] as const,
  );

  await page.goto(`${base}/options.html#sync-history`);
  const happened = page.locator(".happened");
  await happened.getByText("2 pictures arrived from your other devices").waitFor();
  assert.equal(await happened.getByRole("link").count(), 2, "removed pictures have nothing to show");
  await page.getByRole("dialog", { name: "Sync", exact: true }).screenshot({ path: join(out, "map.png") });
  // History links to Check everything, which lives in Help.
  await page.getByRole("link", { name: "Check everything" }).click();
  await page.getByRole("dialog", { name: "Help" }).waitFor();
  // The check runs by itself as Help opens.
  await page.locator(".self-check li").first().waitFor();
  const lines = await page.locator(".self-check li .text").allInnerTexts();
  assert.ok(lines.some((l) => /Your library opens: 4 pictures/.test(l)), lines.join(" | "));
  assert.ok(lines.some((l) => /Sync is off/.test(l)));

  // Back to History for its links.
  await page.goto(`${base}/options.html#sync-history`);
  const [library] = await Promise.all([context.waitForEvent("page"), happened.getByRole("link", { name: "Show 2" }).click()]);
  await library.locator(".grid .card").first().waitFor();
  await library.waitForTimeout(500);
  assert.equal(await library.locator(".grid .card").count(), 2, "only the two that arrived");
  assert.match(await library.locator(".search .token").first().innerText(), /Arrived yesterday/);
  await library.screenshot({ path: join(out, "map-filter.png") });
  await library.locator(".search .token").first().click();
  await library.waitForTimeout(300);
  assert.equal(await library.locator(".grid .card").count(), 4, "the chip's × shows everything again");

  // ⌘K / Ctrl+K: the command bar finds actions, settings and pictures; ↵ runs one.
  await library.keyboard.press("Control+k");
  const bar = library.getByRole("dialog", { name: "Commands and search" });
  await bar.waitFor();
  await library.keyboard.type("sync");
  await bar.locator(".command-row").first().waitFor();
  await bar.screenshot({ path: join(out, "command-bar.png") });
  await library.keyboard.press("ControlOrMeta+a");
  await library.keyboard.type("arrived");
  assert.match(await bar.locator(".command-row.on").innerText(), /What arrived from your other devices \(2\)/);
  await library.keyboard.press("Enter");
  await library.waitForTimeout(300);
  assert.equal(await library.locator(".grid .card").count(), 2, "the command shows the two that arrived");
  console.log("map e2e passed; screenshots in", out);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
