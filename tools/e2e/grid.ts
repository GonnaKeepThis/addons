/**
 * The library grid in headless Chromium: pictures keep their proportions in
 * one height, ↓ moves to the nearest card in the next row, and the
 * format chips filter.
 *
 *   pnpm build && pnpm e2e:grid
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-grid-"));
const sizes: [number, number][] = [
  [400, 300],
  [300, 600],
  [900, 300],
  [500, 500],
  [640, 360],
  [360, 640],
  [800, 500],
  [300, 400],
  [1000, 400],
];
const names = sizes.map(([w, h], i) => {
  const name = `pic-${i}-${w}x${h}.png`;
  writeFileSync(join(pile, name), gradientPng(w, h));
  return name;
});

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles(names.map((n) => join(pile, n)));
  await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.locator(".grid .card img").nth(sizes.length - 1).waitFor({ timeout: 15_000 });
  // Every picture decoded and the rows settled (a fixed wait raced under a loaded machine).
  await page.waitForFunction((n) => {
    const imgs = [...document.querySelectorAll<HTMLImageElement>(".grid .thumb img")];
    return imgs.length === n && imgs.every((i) => i.complete && i.naturalWidth > 0);
  }, sizes.length, { timeout: 15_000 });
  let last = "";
  for (let i = 0; i < 40; i++) {
    const now = await page.evaluate(() => [...document.querySelectorAll(".grid .thumb img")].map((i) => (i as HTMLElement).offsetHeight).join());
    if (now === last) break;
    last = now;
    await page.waitForTimeout(150);
  }

  const thumbs = await page.evaluate(() =>
    // Layout sizes, not bounding boxes: at night cards sit a degree off straight, which widens the box.
    [...document.querySelectorAll<HTMLElement>(".grid .thumb")].map((t) => {
      const img = t.querySelector("img")!;
      return { top: t.closest("li")!.offsetTop, w: img.offsetWidth, h: img.offsetHeight, natural: img.naturalWidth / img.naturalHeight };
    }),
  );
  assert.equal(thumbs.length, sizes.length);
  const rows = new Map<number, typeof thumbs>();
  for (const t of thumbs) rows.set(t.top, [...(rows.get(t.top) ?? []), t]);
  assert.ok(rows.size >= 2, "several rows");
  const heights = thumbs.map((t) => t.h);
  assert.ok(Math.max(...heights) - Math.min(...heights) < 1, `one height for every picture: ${heights.join(", ")}`);
  for (const row of rows.values()) {
    // Each picture shows in its own shape.
    for (const t of row) assert.ok(Math.abs(t.w / t.h - Math.min(3, Math.max(0.5, t.natural))) < 0.06, `proportions kept: ${t.w / t.h} vs ${t.natural}`);
  }
  await page.screenshot({ path: join(out, "grid-proportions.png") });

  // ↓ from the first card lands in the second row.
  const firstRowCount = [...rows.values()][0]!.length;
  await page.locator(".grid .card-open").first().focus();
  await page.keyboard.press("ArrowDown");
  const focusedIndex = await page.evaluate(() => [...document.querySelectorAll(".grid .card-open")].indexOf(document.activeElement!));
  assert.ok(focusedIndex >= firstRowCount && focusedIndex < firstRowCount + [...rows.values()][1]!.length, `↓ goes to the next row (${focusedIndex})`);
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll(".grid .card-open")].indexOf(document.activeElement!)), 0, "↑ comes back");

  // Format chips: only pictures here, and a single choice is no choice, so no chips.
  assert.equal(await page.locator(".format-chips .gk-chip").count(), 0);
  console.log("grid e2e passed; screenshot in", out);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
