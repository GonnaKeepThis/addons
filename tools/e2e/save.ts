/**
 * End-to-end check of the save loop in headless Chromium: Keep on a recorded
 * Reddit post, the worker downloads and stores it, the background pass makes
 * the thumbnail and perceptual hash, and the library shows the item. No
 * network: every request is answered locally.
 *
 *   pnpm build && pnpm e2e:save
 */
import { chromium, type Worker } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng, readBack } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/post-image-funny.html"), "utf8");
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const THREAD = "https://www.reddit.com/r/funny/comments/1y66flm/no_one_love_you/";
const ORIGINAL = "https://i.redd.it/eksnu921pz3i1.jpeg";
const image = gradientPng(320, 240);

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

  const downloads: string[] = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) {
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>t</title></head><body>${fixture}</body></html>` });
    }
    // The page's previews and the original both answer with the test image;
    // the worker's download is the request for the original.
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) {
      if (url === ORIGINAL && route.request().serviceWorker()) downloads.push(url);
      return route.fulfill({ contentType: "image/png", body: image });
    }
    return route.fulfill({ status: 404, body: "" });
  });

  // 1. Keep the post image.
  const page = await context.newPage();
  await page.goto(THREAD);
  await page.locator("#post-image").hover();
  const keep = page.locator("gonnakeepthis-save button.keep");
  await keep.waitFor({ state: "visible" });
  assert.equal(await keep.textContent(), "Keep");
  await keep.click();
  await page.waitForFunction(() => {
    const b = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep");
    return b && b.textContent !== "Keeping…" && b.textContent !== "Keep";
  });
  assert.equal(await keep.textContent(), KEPT, `save failed: ${await keep.getAttribute("title")}`);
  assert.deepEqual(downloads, [ORIGINAL], "the worker downloads the original, once");

  // 2. The record, with context from the page, plus derived thumbnail and hash.
  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  const found = await library.waitForFunction(readBack, undefined, { timeout: 15_000, polling: 250 }).then((h) => h.jsonValue());
  if (!found) throw new Error("nothing stored");
  const stored = found;
  assert.equal(stored.count, 1);
  assert.equal(stored.capture.source.site, "reddit");
  assert.equal(stored.capture.source.community, "funny");
  assert.equal(stored.capture.source.originalMediaUrl, ORIGINAL);
  assert.equal(stored.capture.context.postTitle, "No One Love You?");
  assert.equal(stored.capture.media.mimeType, "image/png");
  assert.equal(stored.capture.media.width, 320);
  assert.match(stored.capture.perceptualHash ?? "", /^[0-9a-f]{16}$/);
  assert.ok(stored.thumbBytes > 0, "a thumbnail was made");

  // 3. The library shows it, from the thumbnail.
  await library.reload();
  const card = library.locator(".grid .card").first();
  await card.waitFor();
  await library.waitForFunction(() => (document.querySelector(".grid .card img") as HTMLImageElement | null)?.complete === true);
  await library.screenshot({ path: join(out, "save-library.png") });

  // 4. Pointing at it again says Kept: in the same tab, after a reload, and in another tab.
  const label = (p: typeof page) =>
    p.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "Kept", undefined, { timeout: 5000 });
  const hoverAgain = async (p: typeof page) => {
    await p.bringToFront();
    await p.mouse.move(0, 0);
    // The sticker lingers 1.5 s after a keep, longer on a busy machine.
    await p.waitForFunction(() => (document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector(".wrap") as HTMLElement | null)?.style.display !== "block", undefined, { timeout: 15_000 });
    await p.locator("#post-image").hover();
  };
  await hoverAgain(page);
  await label(page);
  await page.reload();
  await hoverAgain(page);
  await label(page);
  const other = await context.newPage();
  await other.goto(THREAD);
  await hoverAgain(other);
  await label(other);
  await other.close();

  // 5. Keeping the same file again is a duplicate, not a second item.
  await hoverAgain(page);
  await label(page);
  await keep.click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "In your library");

  // 6. Deleted in the library: the picture is Keep again, without a reload.
  await library.bringToFront();
  await library.reload();
  await library.locator(".grid .card .card-open").first().focus();
  await library.keyboard.press("Delete");
  await library.waitForFunction(() => !document.querySelector(".grid .card"), undefined, { timeout: 5000 });
  await library.waitForTimeout(500);
  await hoverAgain(page);
  await page.waitForTimeout(500);
  assert.equal(await keep.textContent(), "Keep", "a deleted picture is not Kept");
  console.log("save e2e passed; screenshot in", out);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
