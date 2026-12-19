/**
 * Dragging a GIF out of the library in headless Chromium: the drag carries
 * the original file (every frame, its real name) as a file and as a
 * DownloadURL, the library does not import its own drag back, and copying
 * says it only copies a still.
 *
 * What this cannot show: what Finder, WhatsApp or another app does with the
 * drop. That needs a real desktop.
 *
 *   pnpm build && pnpm e2e:drag
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

// Three frames, 48x32.
const GIF = Buffer.from(
  "R0lGODlhMAAgAIEAAOYoeAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQADwAAACwAAAAAMAAgAAAIQQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmQEBACH5BAEPAAEALAAAAAAwACAAgSh45gAAAAAAAAAAAAhBAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmypMmTKFOqXMmypcuXMGPKnEmzps2ZAQEAIfkEAQ8AAQAsAAAAADAAIACB+sgoAAAAAAAAAAAACEEAAQgcSLCgwYMIEypcyLChw4cQI0qcSLGixYsYM2rcyLGjx48gQ4ocSbKkyZMoU6pcybKly5cwY8qcSbOmzZkBAQA7",
  "base64",
);
const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-drag-"));
writeFileSync(join(pile, "spin.gif"), GIF);

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

interface Seen {
  types: string[];
  downloadUrl: string;
  files: { name: string; type: string; size: number; bytes: number[] }[];
}

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles([join(pile, "spin.gif")]);
  await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  const card = page.locator(".grid .card").first();
  await card.locator("img").waitFor({ timeout: 15_000 });
  assert.equal(await card.getAttribute("draggable"), "true", "cards can be dragged");

  // Read what the drag carries once the library's own handler filled it.
  await page.evaluate(() => {
    const w = window as unknown as { seen?: Promise<unknown> };
    w.seen = new Promise((done) =>
      window.addEventListener(
        "dragstart",
        (e) => {
          const dt = e.dataTransfer!;
          const files = [...dt.files];
          const url = [...dt.items].find((i) => i.type === "downloadurl");
          const downloadUrl = new Promise<string>((ok) => (url ? url.getAsString(ok) : ok("")));
          void Promise.all([downloadUrl, ...files.map((f) => f.arrayBuffer())]).then(([downloadUrl, ...buffers]) =>
            done({
              types: [...dt.types],
              downloadUrl,
              files: files.map((f, i) => ({ name: f.name, type: f.type, size: f.size, bytes: [...new Uint8Array(buffers[i] as ArrayBuffer)] })),
            }),
          );
        },
        { once: true },
      ),
    );
  });

  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300); // hover reads the file ahead
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.move(600, 700, { steps: 5 });
  const seen = (await page.evaluate(() => (window as unknown as { seen: Promise<unknown> }).seen)) as Seen;
  // Drop it back on the library: that must not import a copy.
  await page.mouse.up();
  await page.waitForTimeout(500);

  console.log("drag carries", JSON.stringify({ types: seen.types, downloadUrl: seen.downloadUrl, files: seen.files.map(({ bytes, ...f }) => f) }));
  assert.ok(seen.types.includes("Files"), "the drag holds a file");
  assert.equal(seen.files.length, 1);
  const file = seen.files[0]!;
  assert.equal(file.type, "image/gif");
  assert.match(file.name, /^gif-[0-9a-f]{8}\.gif$/, "a plain name: nothing about where it was kept");
  assert.deepEqual(Buffer.from(file.bytes), GIF, "the file is the original GIF, byte for byte (all frames)");
  assert.match(seen.downloadUrl, /^image\/gif:[^:]+\.gif:blob:chrome-extension:\/\//, "DownloadURL for the desktop");
  assert.equal(await page.getByRole("dialog", { name: "Bring in your memes" }).count(), 0, "dropping its own card does not open an import");
  assert.equal(await page.locator(".grid .card").count(), 1, "still one card");

  // No copy for animations: the clipboard would only take the first frame.
  await card.hover();
  assert.equal(await card.locator(".quick-btn.copy").count(), 0, "no copy button on a GIF card");
  await card.locator(".card-open").dblclick();
  await page.getByRole("button", { name: "Download" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Copy/ }).count(), 0, "no copy button in a GIF's detail view");
  assert.equal(await page.locator(".stage").getAttribute("draggable"), "true", "the picture in the detail view can be dragged too");
  console.log("drag e2e passed");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
