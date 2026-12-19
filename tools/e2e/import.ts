/**
 * End-to-end check of bulk import in headless Chromium with the production
 * build: pick a folder (with subfolders, a copy, a zip inside and a file
 * that is not media), see the progress panel finish, and find the items in
 * the library with their folder tags and variant hashes.
 *
 *   pnpm build && pnpm e2e:import
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { zipSync } from "fflate";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

// The pile: loose files (a copy, a text file) and a zip with folders, which become tags.
// Playwright cannot hand a folder to an extension page's folder picker (it
// hangs), so folders arrive inside the zip; the folder walk itself is unit-tested.
const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-pile-"));
const a = gradientPng(200, 150);
const b = gradientPng(160, 160);
const c = gradientPng(120, 90);
const files = {
  "this-is-fine.png": a,
  "this-is-fine copy.png": a,
  "IMG_0042.png": b,
  "readme.txt": Buffer.from("not a meme"),
  "more.zip": Buffer.from(zipSync({ "pile/facepalm/double-facepalm.png": c, "pile/yes/this-is-fine.png": a, "pile/work stuff/IMG_0042.png": b })),
};
for (const [name, data] of Object.entries(files)) writeFileSync(join(pile, name), data);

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
  await page.goto(`chrome-extension://${extensionId}/library.html`);

  await page.getByRole("button", { name: "Import your memes" }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.waitFor();
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(out, "import-pick.png") });

  await panel.locator("input[multiple]").setInputFiles(Object.keys(files).map((f) => join(pile, f)));
  await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
  const tally = await panel.locator(".import-done .tally").innerText();
  assert.match(tally, /3\s*new/, tally);
  assert.match(tally, /3\s*already kept/, tally);
  assert.match(tally, /1\s*skipped/, tally);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "import-done.png") });
  await panel.getByRole("button", { name: "Done" }).click();

  await page.locator(".grid .card img").nth(2).waitFor({ timeout: 15_000 });
  assert.match(await page.locator("main").innerText(), /\b3\s*kept\b/);
  // Folder names became tags.
  assert.equal(await page.locator("nav.tags").getByRole("button", { name: /^pile\b/ }).count(), 0, "no tag for the zip's top folder");
  for (const tag of ["yes", "work stuff", "facepalm"]) {
    await page.locator("nav.tags").getByRole("button", { name: new RegExp(`^${tag}\\b`) }).waitFor();
  }
  // Searching the file name finds it.
  await page.getByRole("searchbox").fill("double facepalm");
  await page.locator(".grid .card").first().waitFor();
  assert.equal(await page.locator(".grid .card").count(), 1);
  await page.getByRole("searchbox").fill("");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "import-library.png") });
  console.log("import e2e passed; screenshots in", out);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
