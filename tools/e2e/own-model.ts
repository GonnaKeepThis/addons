/**
 * End-to-end check of the browser's own model as the tagger nobody sets up,
 * in headless Chromium. Chromium here has no model of its own, so what the
 * background found out is put in storage by hand, one state at a time:
 *
 *   1. the device can run it but does not have it: the library asks one
 *      time, with the size of the download; "Not now" is remembered;
 *   2. the device cannot run it: nothing is offered anywhere;
 *   3. it is here and passed its check: the AI sheet shows it tagging on this
 *      device; "Turn tagging off" stops it, and one tap brings it back.
 *
 *   pnpm build && pnpm e2e own-model
 */
import { chromium, type Worker } from "playwright";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void>; get(keys: string[]): Promise<Record<string, any>> } };
};

const work = mkdtempSync(join(tmpdir(), "gonnakeepthis-own-model-"));
const shots = process.env.GONNAKEEPTHIS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const OWN = "gonnakeepthis:own-model";
const OFFER = "gonnakeepthis:own-model-offer";

const file = join(work, "a.png");
const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x240", "-frames:v", "1", file], { encoding: "utf8" });
assert.equal(r.status, 0, `ffmpeg: ${r.stderr}`);
const picture = readFileSync(file).toString("base64");

const extensionDir = join(work, "extension");
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });

const context = await chromium.launchPersistentContext(join(work, "profile"), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/library.html`);
  await page.evaluate(putItem, picture);
  // The browser as the background names it, so a stored "ready" still answers for this device.
  const browser = await worker.evaluate(() => {
    const brands = (navigator as any).userAgentData?.brands ?? [];
    const c = brands.find((b: { brand: string }) => b.brand === "Google Chrome" || b.brand === "Chromium");
    return c ? `${c.brand} ${c.version}` : (/(Chrome|Firefox)\/(\d+)/.exec(navigator.userAgent)?.slice(1, 3).join(" ") ?? "unknown");
  });
  const put = (w: Worker, items: Record<string, unknown>) => w.evaluate((i) => chrome.storage.local.set(i), items);
  const stored = (w: Worker, key: string) => w.evaluate(async (k) => (await chrome.storage.local.get([k]))[k], key);
  const at = new Date().toISOString();

  // ---- 1. Can run it, does not have it: asked once, with the size.
  await put(worker, { [OWN]: { state: "absent", availability: "downloadable", browser, at } });
  await page.reload();
  const offer = page.getByTestId("own-model-offer");
  await offer.waitFor({ timeout: 10_000 });
  const text = await offer.innerText();
  assert.match(text, /Download it · about 4 GB/);
  assert.match(text, /Stays on this device/);
  if (shots) await page.screenshot({ path: join(shots, "library-offer.png") });
  await offer.getByRole("button", { name: "Not now" }).click();
  await offer.waitFor({ state: "detached" });
  // The answer is written in its turn after the banner goes (storage writes wait for one another): wait for it.
  for (let i = 0; i < 30 && (await stored(worker, OFFER)) !== "no"; i++) await page.waitForTimeout(100);
  assert.equal(await stored(worker, OFFER), "no");
  await page.reload();
  await page.waitForTimeout(800);
  assert.equal(await page.getByTestId("own-model-offer").count(), 0, "asked one time only");
  // The AI sheet still offers it.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html#connect-ai`);
  await options.getByTestId("own-model-offer").waitFor({ timeout: 10_000 });
  if (shots) {
    await options.waitForTimeout(700);
    await options.screenshot({ path: join(shots, "ai-sheet-offer.png") });
  }

  // ---- 2. Cannot run it: never offered.
  await put(worker, { [OFFER]: null, [OWN]: { state: "absent", availability: "unavailable", browser, at } });
  await page.reload();
  await options.reload();
  await page.waitForTimeout(800);
  assert.equal(await page.getByTestId("own-model-offer").count(), 0, "a device that cannot run it is not asked");
  assert.equal(await options.getByTestId("own-model-offer").count(), 0, "nor offered it in the AI sheet");

  // ---- 3. Here and checked: it tags on this device, off is off, one tap brings it back.
  await put(worker, { [OWN]: { state: "ready", browser, at } });
  await options.reload();
  const card = options.locator('[data-card="device"]');
  await card.waitFor({ timeout: 10_000 });
  assert.match(await card.innerText(), /This device/);
  assert.match(await card.innerText(), /Chrome's own model, no key/);
  if (shots) {
    await options.waitForTimeout(700);
    await options.screenshot({ path: join(shots, "ai-sheet-device.png") });
  }
  await card.getByRole("button", { name: "Turn tagging off" }).click();
  await options.waitForTimeout(500);
  const settings = await stored(worker, "aiSettings");
  assert.equal(settings.provider, "off");
  assert.equal(settings.ownModel, false, "off stops the device's own model too");
  await options.goto(`chrome-extension://${id}/options.html#connect-ai`);
  const back = options.getByTestId("own-model-offer");
  await back.waitFor({ timeout: 10_000 });
  await back.getByRole("button", { name: "Tag with it" }).click();
  await options.locator('[data-card="device"]').waitFor({ timeout: 10_000 });
  assert.equal((await stored(worker, "aiSettings")).ownModel, true);

  console.log("own-model e2e: ok");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

// --- page functions -----------------------------------------------------------

async function putItem(base64: string) {
  // Wait for the page to make its library: opening it first would make an empty one.
  while (!(await indexedDB.databases()).some((d) => d.name === "gonnakeepthis-library" && (d.version ?? 0) > 1)) await new Promise((r) => setTimeout(r, 50));
  const db: IDBDatabase = await new Promise((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const contentHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const at = new Date(Date.UTC(2026, 10, 1)).toISOString();
  const tx = db.transaction(["captures", "files"], "readwrite");
  tx.objectStore("files").put({ contentHash, file: new Blob([bytes], { type: "image/png" }) });
  tx.objectStore("captures").put({
    schemaVersion: 18,
    id: "one",
    contentHash,
    createdAt: at,
    updatedAt: at,
    media: { mimeType: "image/png", byteSize: bytes.length, animated: false, width: 320, height: 240 },
    source: { site: "reddit", permalink: "https://www.reddit.com/r/test/comments/1/x/", originalMediaUrl: "https://i.redd.it/1.png", community: "test", nsfw: false },
    context: { postTitle: "Post", replies: [] },
    sightings: [],
    user: { tags: [], favourite: false },
    usage: { count: 0, recent: [] },
  });
  await new Promise((ok) => (tx.oncomplete = ok));
  db.close();
}

