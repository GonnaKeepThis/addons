/**
 * Lift the text, in headless Chromium: a meme opened in the editor, its
 * lines found on this device, one clicked and rewritten in place, Keep,
 * and "Edit again" brings back the rewritten line with the old one gone.
 *
 *   pnpm build && pnpm e2e:lift
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
const picture = join(import.meta.dirname, "fixtures/meme.jpg");
const shots = process.env.SHOTS === "1";

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1360, height: 860 },
  deviceScaleFactor: shots ? 2 : 1,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log("console:", m.text()));
  await page.goto(`${base}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles([picture]);
  await panel.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
  await page.locator(".grid .card .card-open").first().dblclick();
  await page.getByRole("link", { name: /^Edit$/ }).last().click();

  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  const t0 = Date.now();
  await page.locator(".hit.found").nth(1).waitFor({ timeout: 40_000 });
  console.log(`found text in ${Date.now() - t0} ms (incl. the reader starting)`);
  const labels = await page.locator(".hit.found").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  console.log(labels);
  assert.equal(labels.length, 2, "two lines found");
  assert.match(labels[0]!, /DEPLOY ON FRIDAY/);
  assert.match(labels[1]!, /WHAT COULD GO WRONG/);
  assert.match(await page.locator(".lift-hint").innerText(), /2 lines of text found/);
  if (shots) await page.screenshot({ path: join(out, "lift-1-found.png") });

  // Click the top line: it becomes a caption in its place, selected, ready to type over.
  await page.locator(".hit.found").first().click();
  const field = page.locator(".toolbar-text");
  assert.equal(await field.inputValue(), "DEPLOY ON FRIDAY");
  assert.equal(await page.locator(".hit.found").count(), 1, "the lifted line is no longer offered");
  await field.fill("");
  await field.pressSequentially("tests passed locally", { delay: 20 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  if (shots) await page.screenshot({ path: join(out, "lift-2-changed.png") });

  // Undo takes the caption and the erase back in one step.
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  // Undo back to before the lift (typing may have been several steps).
  for (let i = 0; i < 25 && (await page.locator(".hit.found").count()) < 2; i++) await page.keyboard.press("Control+z");
  assert.equal(await page.locator(".hit.found").count(), 2, "undo brings the found line back");
  for (let i = 0; i < 40 && (await page.locator(".hit.caption").count()) < 1; i++) await page.keyboard.press("Control+Shift+z");
  for (let i = 0; i < 40; i++) await page.keyboard.press("Control+Shift+z");
  assert.equal(await page.locator(".hit.found").count(), 1);

  await page.getByRole("button", { name: /^Keep/ }).click();
  await page.locator(".kept-banner").waitFor({ timeout: 15_000 });
  if (shots) await page.screenshot({ path: join(out, "lift-3-result.png") });

  await page.goto(`${base}/library.html`);
  // The edit and its original are one tile, the edit (the newest) on top.
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked .versions-badge")?.textContent?.trim() === "2 versions", undefined, { timeout: 15_000 });
  assert.equal(await page.locator(".grid .card").count(), 1);
  // The pointer picks the version: the right half of a pile of two is the edit.
  const thumb = (await page.locator(".grid .card .thumb").boundingBox())!;
  await page.mouse.dblclick(thumb.x + thumb.width * 0.75, thumb.y + thumb.height / 2);
  await page.getByRole("link", { name: "Edit again" }).last().click();
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  await page.locator(".hit.caption").first().click();
  assert.equal(await page.locator(".toolbar-text").inputValue(), "tests passed locally");
  assert.deepEqual(errors, []);
  console.log("lift e2e: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
