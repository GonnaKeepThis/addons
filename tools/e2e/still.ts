/**
 * A still picture in the editor, in headless Chromium: a JPEG imported into
 * the library, "Edit" from its detail, a caption, Keep, and the result back
 * in the library as a JPEG that opens again with its text ("Edit again").
 *
 *   pnpm build && pnpm e2e:still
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
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  await page.goto(`${base}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles([picture]);
  await panel.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
  await page.locator(".grid .card .card-open").first().dblclick();
  await page.getByRole("link", { name: /^Edit$/ }).last().click();

  // A still: the picture, no timeline or play controls, a size estimate.
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => /KB|MB/.test(document.querySelector(".est b")?.textContent ?? ""), undefined, { timeout: 15_000 });
  assert.equal(await page.locator(".timeline, .film").count(), 0, "no timeline for a still");
  assert.equal(await page.getByRole("button", { name: "Play" }).count(), 0, "no play button for a still");
  assert.match(await page.locator(".topbar small").innerText(), /picture/);
  assert.match(await page.locator(".inspector").innerText(), /kept as JPEG/);

  await page.keyboard.press("t");
  await page.keyboard.type("ship it", { delay: 30 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // Hide a part: H adds a blurred box; Pixelate turns it into blocks, which is what the canvas shows.
  const sample = () =>
    page.locator(".editor canvas.picture").evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext("2d")!.getImageData(Math.round(c.width * 0.45), Math.round(c.height * 0.4), 8, 1).data;
      return [...d].filter((_, i) => i % 4 === 0);
    });
  const before = await sample();
  await page.keyboard.press("h");
  await page.getByRole("toolbar", { name: "Hidden part" }).getByRole("button", { name: "Pixelate" }).click();
  await page.waitForTimeout(200);
  const after = await sample();
  assert.notDeepEqual(after, before, "the part is pixelated");
  assert.ok(new Set(after).size <= 3, `pixelated blocks are flat: ${after}`);
  await page.keyboard.press("Escape");
  if (shots) await page.screenshot({ path: join(out, "still-1-editor.png") });

  await page.getByRole("button", { name: /^Keep/ }).click();
  await page.locator(".kept-banner").waitFor({ timeout: 15_000 });
  assert.match(await page.locator(".kept-banner").innerText(), /In your library/);
  assert.match(await page.locator(".stats").innerText(), /JPEG/);
  if (shots) await page.screenshot({ path: join(out, "still-2-result.png") });

  // Back in the library: the edited one opens again with its text.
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
  assert.equal(await page.locator(".toolbar-text").inputValue(), "ship it");
  await page.keyboard.press("Escape");
  await page.locator(".hit.area").first().click();
  assert.equal(await page.getByRole("toolbar", { name: "Hidden part" }).getByRole("button", { name: "Pixelate" }).getAttribute("class"), "on");
  assert.deepEqual(errors, []);
  console.log("still e2e: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
