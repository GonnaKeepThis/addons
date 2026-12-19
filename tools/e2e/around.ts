/**
 * The pane beside the grid, the doors around a picture and the big view:
 * the pane follows the mouse and the keys, "." puts everything around a
 * picture in order with a head per kind, Enter opens it big with its doors,
 * "]" folds the pane and remembers, narrow windows have no pane.
 *
 *   pnpm build && tsx tools/e2e/around.ts
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { seedItems } from "./seed-items";
import { builtExtension } from "../ext-dir";

const extensionDir = builtExtension("chrome");
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1360, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  page.on("pageerror", (e) => {
    failed = true;
    console.error("pageerror:", String(e));
  });
  await page.goto(`${base}/library.html`);
  await page.waitForLoadState("networkidle");
  await page.evaluate(seedItems);
  await page.reload();
  const card = (id: string) => page.locator(`.grid .card[data-id="${id}"] .card-open`);
  await card("item-1").waitFor();
  const pane = page.getByRole("complementary", { name: "The selected picture" });
  const paneTitle = pane.locator("h2");

  // The pane follows a click at once, and the keys after it.
  await card("item-1").click();
  await assert.doesNotReject(paneTitle.filter({ hasText: "Green after 40 minutes" }).waitFor({ timeout: 3000 }));
  assert.equal(await page.getByRole("dialog").count(), 0, "a click selects, it does not open");
  await page.keyboard.press("ArrowLeft");
  await paneTitle.filter({ hasText: "When they say it's a quick call" }).waitFor({ timeout: 3000 });
  await page.keyboard.press("ArrowRight");
  await paneTitle.filter({ hasText: "Green after 40 minutes" }).waitFor({ timeout: 3000 });

  // Its doors, with counts: one look-alike, two more from the post, one more from the place, one by tag.
  const door = (name: RegExp) => pane.locator(".door").filter({ hasText: name });
  assert.equal((await door(/^Like this/).textContent())?.replace(/\D/g, ""), "1");
  assert.equal((await door(/From the same post/).textContent())?.replace(/\D/g, ""), "2");

  // "." : everything around it, closest first, a head per kind; Esc steps back out.
  await page.keyboard.press(".");
  await page.waitForURL(/around=item-1/);
  const heads = await page.locator(".section-head").allTextContents();
  assert.ok(heads[0]?.startsWith("Like this"), `first head is "Like this": ${heads.join(" | ")}`);
  assert.ok(heads.some((h) => h.startsWith("From the same post")), `a head for the post: ${heads.join(" | ")}`);
  const order = await page.locator(".grid .card").evaluateAll((cs) => cs.map((c) => (c as HTMLElement).dataset.id));
  assert.deepEqual(order.slice(0, 2), ["item-1", "item-2"], "the picture, then its look-alike");
  assert.deepEqual(new Set(order.slice(2, 4)), new Set(["item-4", "item-7"]), "then the rest of its post");
  await page.locator("body").press("Escape");
  await page.waitForURL((u) => !u.search.includes("around="));

  // A door from the pane goes straight to its part of the order.
  await card("item-1").click();
  await door(/From the same post/).click();
  await page.waitForFunction(() => new URLSearchParams(location.search).has("page") || new URLSearchParams(location.search).has("around"));

  // Enter opens it big, with the same doors; arrows walk; Esc closes back to the card.
  await page.goto(`${base}/library.html`);
  await card("item-1").click();
  await page.keyboard.press("Enter");
  const big = page.getByRole("dialog");
  await big.waitFor();
  assert.ok(await big.evaluate((d) => d.classList.contains("peek")));
  assert.ok((await big.locator(".door").count()) >= 4, "the big view has the doors");
  const box = await big.boundingBox();
  assert.ok(box && box.width > 1000, `the big view is big: ${box?.width}`);
  await page.keyboard.press("ArrowRight");
  await big.locator(".position").filter({ hasText: /^3 of/ }).waitFor({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await big.waitFor({ state: "detached" });

  // The door to the post shows as a pivot in the search box; ⌫ in the empty box takes it off.
  await card("item-1").click();
  await door(/From the same post/).click();
  await page.locator(".search .token").waitFor();
  await page.locator(".search input").focus();
  await page.keyboard.press("Backspace");
  await page.locator(".search .token").waitFor({ state: "detached" });

  // "]" folds the pane, and the library remembers it.
  await card("item-1").focus();
  await page.keyboard.press("]");
  await pane.waitFor({ state: "detached" });
  await page.reload();
  await card("item-1").waitFor();
  assert.equal(await pane.count(), 0, "still folded after a reload");
  await card("item-1").focus();
  await page.keyboard.press("]");
  await pane.waitFor();

  // A narrow window has no room beside the grid: no pane, a click opens it.
  await page.setViewportSize({ width: 960, height: 800 });
  await pane.waitFor({ state: "detached" });
  await card("item-1").click();
  await page.getByRole("dialog").waitFor();

  // The popup: ⌘/Ctrl+I peeks in the grid's place with the doors; a door narrows; Esc steps back.
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 400, height: 600 });
  await popup.goto(`${base}/popup.html`);
  await popup.locator(".finder-grid .tile").first().waitFor();
  const tile = popup.locator(`.finder-grid .tile:has(img[alt="Green after 40 minutes"])`).first();
  await tile.hover();
  await popup.locator("input[type=search]").focus();
  await popup.keyboard.press("Control+i");
  const peek = popup.getByRole("region", { name: "The selected picture" });
  await peek.waitFor();
  await peek.locator("h3").filter({ hasText: "Green after 40 minutes" }).waitFor();
  await peek.locator(".door").filter({ hasText: "From the same post" }).click();
  await peek.waitFor({ state: "detached" });
  await popup.locator(".finder-around").waitFor();
  await popup.waitForFunction(() => document.querySelectorAll(".finder-grid .tile").length === 3);
  await popup.keyboard.press("Escape");
  await popup.locator(".finder-around").waitFor({ state: "detached" });
  await popup.waitForFunction(() => document.querySelectorAll(".finder-grid .tile").length === 10);
  console.log("ok: pane, doors, around order, big view, fold, popup peek");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
