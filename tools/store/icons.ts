/**
 * Renders apps/extension/ui/logo.svg (the one logo source) into the extension's icon set and the store icons.
 *   pnpm store:icons
 * Writes apps/extension/public/icon/<size>.png (picked up by WXT) and
 * store/assets/store-icon-128.png (Chrome's 96px artwork inside 16px padding).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const svg = await readFile(join(root, "apps/extension/ui/logo.svg"), "utf8");

const browser = await chromium.launch();
const page = await browser.newPage();

async function render(size: number, artwork: number): Promise<Buffer> {
  await page.setViewportSize({ width: size, height: size });
  const pad = (size - artwork) / 2;
  await page.setContent(
    `<html><body style="margin:0;background:transparent">` +
      `<div style="width:${artwork}px;height:${artwork}px;margin:${pad}px">${svg.replace("<svg ", `<svg width="${artwork}" height="${artwork}" `)}</div>` +
      `</body></html>`,
  );
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

await mkdir(join(root, "apps/extension/public/icon"), { recursive: true });
for (const size of [16, 32, 48, 96, 128]) {
  await writeFile(join(root, `apps/extension/public/icon/${size}.png`), await render(size, size));
}
await mkdir(join(root, "store/assets"), { recursive: true });
await writeFile(join(root, "store/assets/store-icon-128.png"), await render(128, 96));
await browser.close();
console.log("icons written");
