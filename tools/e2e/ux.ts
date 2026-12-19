/**
 * End-to-end check of the library's interaction rules in headless Chromium:
 * Escape closes the innermost thing first, focus stays in an open dialog and
 * goes back to where it came from, ← → walk the results, delete offers Undo
 * (and ⌘/Ctrl+Z) instead of asking, the search survives a reload, and
 * Escape with nothing open steps back (search, filters, out of Make).
 *
 *   pnpm build && pnpm e2e:ux
 */
import { chromium, type Page } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { E2E_LOOK_UNKEPT as UNKEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-ux-"));
const names = ["smug.png", "panic.png", "facepalm.png"];
names.forEach((name, i) => writeFileSync(join(pile, name), gradientPng(120 + i * 30, 100 + i * 20)));

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 820 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

/** What has focus, described: the dialog it sits in and its accessible name. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return {
      dialog: a?.closest("[role=dialog]")?.getAttribute("aria-label") ?? a?.closest("[role=dialog]")?.querySelector("h2, .gk-eyebrow")?.textContent ?? null,
      label: a?.getAttribute("aria-label") ?? a?.textContent?.trim() ?? "",
      card: a?.closest(".card")?.getAttribute("data-id") ?? null,
    };
  });
const kept = async (page: Page) => (await page.locator(".count-pill").innerText()).trim();

let failed = false;
let page: Page | undefined;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  page = await context.newPage();
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await page.goto(`chrome-extension://${extensionId}/library.html`);

  // Import: focus starts on the first choice; Escape closes and focus goes back.
  // Import lives in the header's More menu, under the Control Center: Enter opens it, ↓ and Enter pick Import.
  const moreButton = page.getByRole("button", { name: "More" });
  await moreButton.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menu").waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.waitFor();
  assert.equal((await focused(page)).label, "Choose files", "import opens on its first choice");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  // Focus goes back on the next frame; a loaded machine can be a few frames late.
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More", undefined, { timeout: 2000 }).catch(() => {});
  assert.equal((await focused(page)).label, "More", "focus returns to the More button");

  await moreButton.click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  await panel.locator("input[multiple]").setInputFiles(names.map((n) => join(pile, n)));
  await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.locator(".grid .card img").nth(2).waitFor({ timeout: 15_000 });
  assert.equal(await kept(page), "3 kept");

  // Into the grid from the search box, open with Enter.
  await page.getByRole("searchbox").focus();
  await page.keyboard.press("ArrowDown");
  const firstCard = (await focused(page)).card;
  assert.ok(firstCard, "↓ from search focuses the first card");
  await page.keyboard.press("Enter");
  const detail = page.locator(".detail[role=dialog]");
  await detail.waitFor();
  assert.match(await detail.locator(".position").innerText(), /1 of 3/);

  // → walks the results.
  await page.keyboard.press("ArrowRight");
  assert.match(await detail.locator(".position").innerText(), /2 of 3/);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");

  // Tab never leaves the open drawer.
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => !!document.activeElement?.closest(".detail")), `Tab ${i + 1} stayed in the drawer`);
  }

  // Escape in a half-typed tag clears it; the drawer stays.
  const tagInput = detail.getByLabel("Add tags");
  await tagInput.fill("half typed");
  await page.keyboard.press("Escape");
  assert.equal(await tagInput.inputValue(), "");
  assert.equal(await detail.count(), 1, "first Escape only cleared the tag");

  // Selecting text and letting go on the backdrop does not close it.
  const box = (await detail.locator(".gk-eyebrow").boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(40, 400, { steps: 4 });
  await page.mouse.up();
  assert.equal(await detail.count(), 1, "a drag ending on the backdrop keeps the drawer");

  await page.screenshot({ path: join(out, "ux-detail.png") });
  // Second Escape closes it, and focus lands on the card last shown (the second).
  await page.keyboard.press("Escape");
  await detail.waitFor({ state: "detached" });
  await page.waitForTimeout(60);
  const second = await page.locator(".grid .card").nth(1).getAttribute("data-id");
  assert.equal((await focused(page)).card, second, "focus returns to the item last shown");

  // Delete from the grid: no question, a toast with Undo, focus on the neighbour.
  await page.keyboard.press("Delete");
  const toast = page.locator(".gk-toast", { hasText: UNKEPT });
  await toast.waitFor();
  await page.waitForTimeout(400);
  assert.equal(await toast.getByRole("button", { name: "Undo" }).count(), 1);
  assert.equal(await kept(page), "2 kept");
  assert.ok((await focused(page)).card, "focus moved to a neighbouring card");
  await page.screenshot({ path: join(out, "ux-undo.png") });
  await page.keyboard.press(`${mod}+z`);
  await page.locator(".gk-toast", { hasText: "Restored." }).waitFor();
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "3 kept");
  await page.waitForFunction((id) => document.activeElement?.closest(".card")?.getAttribute("data-id") === id, second, { timeout: 2000 });

  // Undo from the toast button too.
  await page.keyboard.press("Delete");
  await page.locator(".gk-toast", { hasText: UNKEPT }).getByRole("button", { name: "Undo" }).click();
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "3 kept");

  // The Unkeep button on a card, found by pointing at it (no keyboard).
  const card = page.locator(".grid .card").first();
  await card.hover();
  await card.getByRole("button", { name: "Unkeep" }).hover();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, "ux-unkeep-hover.png") });
  await card.getByRole("button", { name: "Unkeep" }).click();
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "2 kept");
  await page.screenshot({ path: join(out, "ux-unkeep-card.png") });
  await page.locator(".gk-toast", { hasText: UNKEPT }).getByRole("button", { name: "Undo" }).click();
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "3 kept");

  // The labelled Unkeep button in the detail view.
  await page.locator(".grid .card .card-open").first().dblclick();
  const drawer = page.locator(".detail[role=dialog]");
  await drawer.waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, "ux-unkeep-detail.png") });
  await drawer.getByRole("button", { name: "Unkeep" }).click();
  await drawer.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "2 kept");
  await page.locator(".gk-toast", { hasText: UNKEPT }).getByRole("button", { name: "Undo" }).click();
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "3 kept");

  // An unkeep stays in Recently removed after the toast and a reload: More › Recently removed puts it back.
  await page.locator(".grid .card").first().getByRole("button", { name: "Unkeep" }).click({ force: true });
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "2 kept");
  await page.reload();
  await page.locator(".grid .card").first().waitFor();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Recently removed/ }).click();
  const bin = page.getByRole("dialog", { name: "Recently removed" });
  await bin.waitFor();
  await bin.locator(".removed-tile").first().waitFor();
  assert.equal(await bin.locator(".removed-tile").count(), 1);
  assert.match(await bin.innerText(), /removed here/i);
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".removed-sheet")!.parentElement!).opacity === "1");
  await page.screenshot({ path: join(out, "ux-recently-removed.png") });
  await bin.locator(".removed-tile").first().click();
  await bin.getByRole("button", { name: /Put 1 back/ }).click();
  await page.waitForFunction(() => document.querySelector(".count-pill")?.textContent?.trim() === "3 kept");
  await bin.getByText(/Nothing here/).waitFor();
  await page.keyboard.press("Escape");
  await bin.waitFor({ state: "detached" });

  // Export these: what a search shows, as a zip Import takes.
  await page.getByRole("searchbox").first().fill("smug");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 1);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export these 1 as a zip" }).click();
  const zipFile = join(out, "ux-export-these.zip");
  await (await download).saveAs(zipFile);
  const { unzipSync, strFromU8 } = await import("fflate");
  const { readFileSync } = await import("node:fs");
  const zipped = unzipSync(readFileSync(zipFile));
  assert.equal(JSON.parse(strFromU8(zipped["library.json"]!)).captures.length, 1);
  assert.equal(Object.keys(zipped).filter((n) => n.startsWith("files/")).length, 1);
  await page.getByRole("searchbox").first().fill("");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 3);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // ? lists the keys; Escape closes it and focus goes back.
  await page.keyboard.press("?");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await sheet.waitFor();
  // Past the hover cards' half second: a tip on the focused control must not cost an extra Escape.
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, "ux-shortcuts.png") });
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });

  // ⌘/Ctrl+K opens the command bar; Escape closes it.
  await page.keyboard.press(`${mod}+k`);
  const bar = page.getByRole("dialog", { name: "Commands and search" });
  await bar.waitFor();
  await page.keyboard.press("Escape");
  await bar.waitFor({ state: "detached" });

  // / searches; the query lives in the address and survives a reload.
  await page.keyboard.press("/");
  await page.keyboard.type("panic");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 1);
  await page.reload();
  assert.equal(await page.getByRole("searchbox").inputValue(), "panic");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 1);

  // F1 opens About and contact; Escape closes it. The More menu leads to the Control Center.
  await page.keyboard.press("F1");
  const about = page.getByRole("dialog", { name: "About GonnaKeepThis" });
  await about.waitFor();
  assert.ok(await about.getByRole("link", { name: "support@gonnakeepthis.dev" }).isVisible(), "About shows the support address");
  await page.keyboard.press("Escape");
  await about.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "More" }).click();
  assert.ok(await page.getByRole("menuitem", { name: "Control Center" }).isVisible(), "the More menu leads to the Control Center");
  await page.keyboard.press("Escape");

  // Escape on the library steps back towards everything: typed words first,
  // wherever focus is, then every chosen filter at once.
  await page.locator(".grid .card-open").first().focus();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 3);
  assert.equal(await page.getByRole("searchbox").inputValue(), "", "Escape cleared the search");
  await page.goto(`chrome-extension://${extensionId}/library.html?fav=1&tag=nothing-has-this`);
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 0);
  await page.getByRole("searchbox").focus();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 3);
  assert.ok(!/fav=|tag=/.test(page.url()), `Escape cleared the filters (${page.url()})`);

  // The NSFW switch lives in the address like the other choices: a reload keeps it on.
  await page.evaluate(
    () =>
      new Promise<void>((ok, fail) => {
        const req = indexedDB.open("gonnakeepthis-library");
        req.onerror = () => fail(req.error);
        req.onsuccess = () => {
          const tx = req.result.transaction("captures", "readwrite");
          const store = tx.objectStore("captures");
          const first = store.openCursor();
          first.onsuccess = () => first.result!.update({ ...first.result!.value, source: { ...first.result!.value.source, nsfw: true } });
          tx.oncomplete = () => (req.result.close(), ok());
          tx.onabort = () => fail(tx.error);
        };
      }),
  );
  await page.reload();
  await page.locator(".grid .card.nsfw").waitFor();
  await page.getByRole("checkbox", { name: "NSFW" }).check();
  await page.waitForURL(/[?&]nsfw=1/);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 3);
  assert.ok(await page.getByRole("checkbox", { name: "NSFW" }).isChecked(), "the NSFW switch is still on after a reload");
  assert.equal(await page.locator(".grid .card.nsfw").count(), 0, "nothing is blurred after the reload");
  await page.getByRole("checkbox", { name: "NSFW" }).uncheck();
  await page.waitForFunction(() => !/nsfw=/.test(location.search));

  // A wrong NSFW mark comes off in the pane beside the grid and in the big view, and goes back on there.
  await page.locator(".grid .card.nsfw .card-open").click();
  const pane = page.locator(".inspector");
  await pane.getByRole("button", { name: "Unmark NSFW" }).click();
  await pane.getByRole("button", { name: "Mark NSFW" }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".grid .card.nsfw").length === 0);
  await page.screenshot({ path: join(out, "ux-nsfw-mark.png") });
  await pane.getByRole("button", { name: "Open big" }).click();
  const big = page.locator(".detail[role=dialog]");
  await big.getByRole("button", { name: "Mark NSFW" }).click();
  await page.locator(".grid .card.nsfw").waitFor();
  // With the switch off, the big view and the pane keep it blurred too; one click shows the one opened.
  const veil = big.getByRole("button", { name: "NSFW · Show it" });
  await veil.waitFor();
  assert.match(await big.locator(".peek-stage :is(img, video)").first().evaluate((e) => getComputedStyle(e).filter), /blur/, "the big view is blurred");
  assert.match(await pane.locator(".view :is(img, video)").first().evaluate((e) => getComputedStyle(e).filter), /blur/, "the pane is blurred");
  assert.equal(await big.locator(".peek-stage").getAttribute("draggable"), "false", "a veiled picture can't be dragged out");
  await page.screenshot({ path: join(out, "ux-nsfw-veiled.png") });
  await veil.click();
  await veil.waitFor({ state: "detached" });
  assert.equal(await big.locator(".peek-stage :is(img, video)").first().evaluate((e) => getComputedStyle(e).filter), "none", "shown after the click");
  await big.getByRole("button", { name: "Unmark NSFW" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".grid .card.nsfw").length === 0);
  await page.screenshot({ path: join(out, "ux-nsfw-mark-big.png") });
  await page.keyboard.press("Escape");
  await big.waitFor({ state: "detached" });

  // Make goes back to the library on Escape while there is nothing to lose.
  await page.getByRole("link", { name: "Make" }).click();
  await page.waitForURL(/maker\.html/);
  await page.getByRole("heading", { name: "Make" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForURL(/library\.html/);

  console.log("ux e2e passed; screenshots in", out);
} catch (error) {
  failed = true;
  console.error(error);
  if (page) {
    console.error("state:", await page.evaluate(() => ({
      search: (document.querySelector("input[type=search]") as HTMLInputElement | null)?.value,
      cards: [...document.querySelectorAll(".grid .card")].map((c) => c.getAttribute("data-id")?.slice(0, 6)),
      active: document.activeElement?.outerHTML.slice(0, 120),
      url: location.href,
    })));
    await page.screenshot({ path: join(out, "ux-failure.png") });
  }
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
