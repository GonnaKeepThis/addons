/**
 * End-to-end check of link-only saving in headless Chromium: with Settings >
 * Saving on "Keep a link", Keep on a recorded Reddit post stores the record,
 * the conversation, a thumbnail and the perceptual hash, but not the file.
 * "Keep the file" on the item's page then fetches the original from the
 * source, checks it against the saved hash and stores it. No network.
 *
 *   pnpm build && pnpm e2e:link
 */
import { chromium, type Worker } from "playwright";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng, readBack } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/post-image-funny.html"), "utf8");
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
  await worker.evaluate(() => chrome.storage.local.set({ "gonnakeepthis:saving": { store: "link", keepWhenUsed: true } }));

  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) {
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>t</title></head><body>${fixture}</body></html>` });
    }
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) {
      return route.fulfill({ contentType: "image/png", body: image });
    }
    return route.fulfill({ status: 404, body: "" });
  });

  const page = await context.newPage();
  await page.goto(THREAD);
  await page.locator("#post-image").hover();
  const keep = page.locator("gonnakeepthis-save button.keep");
  await keep.waitFor({ state: "visible" });
  await keep.click();
  await page.waitForFunction(() => {
    const b = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep");
    return b && b.textContent !== "Keeping…" && b.textContent !== "Keep";
  });
  assert.equal(await keep.textContent(), KEPT, `save failed: ${await keep.getAttribute("title")}`);

  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  const stored = await library.waitForFunction(readBack, undefined, { timeout: 15_000, polling: 250 }).then((h) => h.jsonValue());
  if (!stored) throw new Error("nothing stored");
  assert.equal(stored.capture.media.stored, "link");
  assert.equal(stored.files, 0, "no file kept");
  assert.ok(stored.thumbBytes > 0, "a thumbnail was made from the download");
  assert.match(stored.capture.perceptualHash ?? "", /^[0-9a-f]{16}$/);
  assert.equal(stored.capture.context.postTitle, "No One Love You?");

  // The item's page offers to keep the file, which fetches the original again.
  await library.reload();
  await library.locator(".grid .card").first().waitFor();
  await library.locator(".grid .card .card-open").first().dblclick();
  await library.getByRole("button", { name: "Keep the file" }).click();
  const fileKept = () =>
    library.evaluate(async () => {
      const db: IDBDatabase = await new Promise((ok) => {
        const req = indexedDB.open("gonnakeepthis-library");
        req.onsuccess = () => ok(req.result);
      });
      const get = (store: string) =>
        new Promise<unknown[]>((ok) => {
          const req = db.transaction(store).objectStore(store).getAll();
          req.onsuccess = () => ok(req.result as unknown[]);
        });
      const [captures, files] = [await get("captures"), await get("files")];
      db.close();
      const c = captures[0] as { media: { stored: string } };
      return c.media.stored === "file" && files.length === 1;
    });
  let ok = false;
  for (let i = 0; i < 60 && !(ok = await fileKept()); i++) await new Promise((r) => setTimeout(r, 250));
  assert.ok(ok, "the file is kept after Keep the file");
  console.log("link-only e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
