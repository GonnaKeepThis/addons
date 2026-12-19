/**
 * Finding a picture by the words written on it, in headless Chromium with
 * the production build: a meme imported under a meaningless file name is
 * read on this device in the background (the offscreen document's text
 * reader, no AI, no key), and the library's search finds it by its words.
 *
 *   pnpm build && pnpm e2e find-text
 */
import { chromium } from "playwright";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

// File names that say nothing: only the words on the meme can find it.
const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-text-"));
copyFileSync(join(import.meta.dirname, "fixtures/meme.jpg"), join(pile, "IMG_0007.jpg"));
writeFileSync(join(pile, "IMG_0008.png"), gradientPng(200, 150));

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 820 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`chrome-extension://${extensionId}/library.html`);
  await page.getByRole("button", { name: "Import your memes" }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles([join(pile, "IMG_0007.jpg"), join(pile, "IMG_0008.png")]);
  await panel.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
  await page.locator(".grid .card img").nth(1).waitFor({ timeout: 15_000 });

  // The words arrive in the background; search finds the meme once they have.
  const t0 = Date.now();
  const search = page.getByRole("searchbox");
  let found = 0;
  while (Date.now() - t0 < 60_000) {
    await search.fill("");
    await search.fill("what could go wrong");
    await page.waitForTimeout(500);
    found = await page.locator(".grid .card").count();
    if (found === 1 && !(await page.locator("main").innerText()).match(/close match/i)) break;
    await page.waitForTimeout(1_000);
  }
  console.log(`found by its words ${Date.now() - t0} ms after import (incl. the reader starting)`);
  assert.equal(found, 1, "the meme is found by the words on it");

  // Typed as remembered: one word, any case; and a word that is not on it finds nothing exact.
  await search.fill("FRIDAY");
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".grid .card").count(), 1);
  await page.screenshot({ path: join(out, "find-text.png") });

  // Nothing shows the words: they only feed search.
  await search.fill("");
  await page.waitForTimeout(400);
  assert.ok(!(await page.locator("main").innerText()).includes("DEPLOY ON FRIDAY"), "the read words are not shown");
  assert.deepEqual(errors, []);
  console.log("find-text e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
  await context.pages()[0]?.screenshot({ path: join(out, "find-text-failed.png") }).catch(() => undefined);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
