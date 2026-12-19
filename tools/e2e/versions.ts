/**
 * Versions of one picture: a kept picture and what was made from it are one
 * tile. The tile shows the newest (or the one used last), V and the pointer
 * flip through them, the pane and the big view list them, every action
 * applies to the one showing, and a post counts them once.
 *
 *   pnpm build && tsx tools/e2e/versions.ts
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { seedItems } from "./seed-items";
import { builtExtension } from "../ext-dir";

/** Runs in the library page: two pictures made from item-8 (words added, then an AI edit of that). */
async function seedVersions(): Promise<void> {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const original = await new Promise<Record<string, unknown>>((ok, fail) => {
    const req = db.transaction("captures").objectStore("captures").get("item-8");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const draw = async (word: string, bg: string) => {
    const c = new OffscreenCanvas(400, 400);
    const x = c.getContext("2d")!;
    x.fillStyle = bg;
    x.fillRect(0, 0, 400, 400);
    x.font = "bold 80px Impact, Arial Black, sans-serif";
    x.textAlign = "center";
    x.fillStyle = "#fff";
    x.fillText(word, 200, 230);
    return c.convertToBlob({ type: "image/png" });
  };
  const recipe = { startMs: 0, endMs: 0, fps: 10, width: 400, speed: 1, direction: "forward", plays: 0, colors: 256, dither: false, stickers: [], format: "image" };
  const versions = [
    { id: "ver-run", word: "RUN", bg: "#555", minutes: 2, more: { made: { fromId: "item-8", recipe: { ...recipe, captions: [{ text: "RUN", position: "bottom", size: 0.2, style: "meme" }] }, madeAt: new Date().toISOString() } }, tags: ["sarcasm", "legs"] },
    { id: "ver-hat", word: "HAT", bg: "#775", minutes: 1, more: { edited: { fromIds: ["ver-run"], names: [""], mode: "each", marks: [], action: "custom:hat", fields: {}, prompt: "give it a hat", provider: "gemini", model: "test", params: {}, editedAt: new Date().toISOString() } }, tags: ["sarcasm"] },
  ];
  for (const v of versions) {
    const file = await draw(v.word, v.bg);
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    // Older than every seeded picture's neighbour in time, so the pile's place in the grid is the original's.
    const at = new Date(Date.now() - v.minutes * 60_000).toISOString();
    const capture = { ...original, id: v.id, contentHash, createdAt: at, updatedAt: at, media: { mimeType: "image/png", byteSize: file.size, width: 400, height: 400, animated: false }, user: { tags: v.tags, favourite: false }, usage: { count: 0 }, ...v.more };
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      tx.objectStore("captures").put(capture);
      tx.objectStore("files").put({ contentHash, file });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  }
  db.close();
}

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
  await page.locator('.grid .card[data-id="item-8"]').waitFor();
  await page.evaluate(seedVersions);
  await page.reload();
  const cards = page.locator(".grid .card");
  const pile = page.locator(".grid .card.stacked");
  const shown = () => pile.getAttribute("data-id");
  const pane = page.getByRole("complementary", { name: "The selected picture" });

  // Twelve records, ten tiles: the three versions are one pile, showing the newest.
  await pile.waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 10);
  assert.equal(await pile.count(), 1);
  assert.equal(await shown(), "ver-hat", "the newest version is on top");
  assert.equal((await pile.locator(".versions-badge").innerText()).trim(), "3 versions");
  assert.equal(await pile.locator(".page-badge:not(.versions-badge)").count(), 0, "an edit is not a second picture from the post");
  assert.equal(await page.getByRole("button", { name: "Stacks" }).count(), 0, "the stacks trial is gone");

  // V flips forward from the top (the last of three) to the original, ⇧V back; the pane follows and lists them.
  // A click chooses the version under the pointer: the right end of the picture is the last one.
  const thumb = (await pile.locator(".thumb").boundingBox())!;
  await page.mouse.click(thumb.x + thumb.width * 0.9, thumb.y + thumb.height / 2);
  await pane.locator(".version-strip .version").nth(2).and(pane.locator(".on")).waitFor({ timeout: 3000 });
  assert.deepEqual(await pane.locator(".version-strip .version span").allInnerTexts(), ["original", "words added", "AI edit"]);
  await page.keyboard.press("v");
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "item-8");
  await pane.locator(".version-strip .version.on").filter({ hasText: "original" }).waitFor({ timeout: 3000 });
  assert.ok(await pile.locator(".card-open").evaluate((b) => b === document.activeElement), "the tile keeps the keys while it flips");
  await page.keyboard.press("Shift+V");
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "ver-hat");

  // The strip picks one; the tile shows it too.
  await pane.locator(".version-strip .version").filter({ hasText: "words added" }).click();
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "ver-run");

  // Moving on gives the pile back its top version.
  await pile.locator(".card-open").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "ver-hat");

  // The pointer flips through them in place; leaving puts the top one back.
  const box = (await pile.locator(".thumb").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "item-8");
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "ver-run");
  await page.mouse.move(5, 5);
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "ver-hat");

  // Search reads every version: a tag only one has brings that one, alone and unpiled.
  await page.locator(".search input").fill("legs");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 1);
  assert.equal(await cards.first().getAttribute("data-id"), "ver-run");
  assert.equal(await pile.count(), 0, "one match is no pile");
  await page.locator(".search input").fill("");
  await pile.waitFor();

  // Unkeep removes only the version showing; the others stay together; undo brings it back.
  await pile.locator(".card-open").focus();
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked")?.getAttribute("data-id") === "ver-run");
  assert.equal((await pile.locator(".versions-badge").innerText()).trim(), "2 versions");
  assert.equal(await cards.count(), 10);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked .versions-badge")?.textContent?.trim() === "3 versions");

  // The big view lists them too, and stepping to another picture is still one step per tile.
  await pile.locator(".card-open").focus();
  await page.keyboard.press("Enter");
  const big = page.getByRole("dialog");
  await big.locator(".version-strip .version").filter({ hasText: "original" }).click();
  await big.locator(".version-strip .version.on").filter({ hasText: "original" }).waitFor({ timeout: 3000 });
  await big.locator(".position").filter({ hasText: /of 10/ }).waitFor({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await big.waitFor({ state: "detached" });
  assert.equal(await shown(), "item-8", "the version chosen in the big view stays on the tile");

  // A badge is never cut off.
  const cut = await page.locator(".grid .page-badge").evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1).length);
  assert.equal(cut, 0, "no badge is cut off");

  // The popup picker: one tile for the three, flipped in place with ⌥→ and ⌥←; the footer says which it is.
  const popup = await context.newPage();
  popup.on("pageerror", (e) => {
    failed = true;
    console.error("pageerror (popup):", String(e));
  });
  await popup.setViewportSize({ width: 400, height: 600 });
  await popup.goto(`${base}/popup.html`);
  await popup.locator(".finder-grid .tile").first().waitFor();
  await popup.waitForFunction(() => document.querySelectorAll(".finder-grid .tile").length === 10);
  const stack = popup.locator(".finder-grid .tile").filter({ has: popup.locator(".badge", { hasText: "/3" }) });
  assert.equal(await stack.count(), 1, "one tile stands for the three");
  const mark = async () => (await stack.locator(".badge").innerText()).trim();
  const before = await mark();
  await stack.hover();
  await popup.locator("input[type=search]").focus();
  await popup.keyboard.press("Alt+ArrowRight");
  await popup.waitForFunction((was) => document.querySelector(".finder-grid .tile.on .badge")?.textContent?.trim() !== was, before);
  const after = await mark();
  assert.notEqual(after, before, "⌥→ flips to another version");
  assert.match(await popup.locator("body").innerText(), /original|words added|AI edit/, "the footer names the version");
  await popup.keyboard.press("Alt+ArrowLeft");
  await popup.waitForFunction((was) => document.querySelector(".finder-grid .tile.on .badge")?.textContent?.trim() === was, before);
  assert.equal(await popup.locator(".finder-grid .tile").count(), 10, "flipping moves nothing else");
  // The footer's list of actions has no room below: it opens upward, whole and inside the window.
  await popup.getByRole("button", { name: "Everything you can do with it" }).click();
  const menu = (await popup.getByRole("menu").boundingBox())!;
  assert.ok(menu.y >= 0 && menu.y + menu.height <= 600, `the list fits the popup: ${menu.y} to ${menu.y + menu.height}`);
  await popup.keyboard.press("Escape");
  await popup.getByRole("menu").waitFor({ state: "detached" });
  await popup.locator("input[type=search]").focus();
  // Typed words find the one version that has them.
  assert.equal(await stack.locator(".badge.version").evaluate((b) => getComputedStyle(b).opacity), "1", "the count stays on the tile being looked at");
  await popup.locator("input[type=search]").fill("legs");
  await popup.waitForFunction(() => document.querySelectorAll(".finder-grid .tile").length === 1);
  assert.equal(await popup.locator(".finder-grid .tile .badge", { hasText: "/" }).count(), 0, "one match is no pile");
  console.log("ok: versions pile, flip by key and pointer, strips, search, unkeep one, big view");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
