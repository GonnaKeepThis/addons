/**
 * End-to-end check of "Keep this" in the right-click menu, in headless
 * Chromium with the production build. No network: every site is routed.
 *
 * Playwright cannot open the browser's own context menu, so the test calls
 * the menu's click handler in the worker with the info Chromium would pass.
 * A real click grants activeTab for the page; the test copies the build and
 * grants the page's origin in its manifest instead. The media hosts are not
 * granted, like on a real page: one sends CORS headers (the worker downloads
 * it), one does not (the extension says so and offers to ask for access).
 *
 *   pnpm build && pnpm e2e:keep
 */
import { chromium, type Page, type Worker } from "playwright";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions.push("https://memes.example.test/*");
writeFileSync(manifestPath, JSON.stringify(manifest));

const PAGE = "https://memes.example.test/2026/best-reactions";
const OPEN_CDN = "https://cdn.example.test/reactions/shrug.png";
// A real server, not a routed response: Playwright's routing skips CORS checks for the worker.
const lockedServer = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "image/png" });
  res.end(gradientPng(50, 50));
});
await new Promise<void>((ok) => lockedServer.listen(0, "127.0.0.1", ok));
const LOCKED = `http://127.0.0.1:${(lockedServer.address() as AddressInfo).port}/private/nope.png`;
const FULL = "https://cdn.example.test/full/party.png";
const THUMB = "https://cdn.example.test/thumbs/party.jpg";

const HTML = `<!doctype html><html><head><title>Best reactions of 2026 | Memes</title>
<meta property="og:title" content="The best reactions of 2026"><meta name="author" content="Ana Pop">
<style>body{font:16px system-ui;margin:40px;background:#fff}img{width:240px;height:180px;display:block}</style></head>
<body><h1>The best reactions of 2026</h1>
<figure><img id="shrug" src="${OPEN_CDN}" alt="cat shrugging"><figcaption>For when the deploy works and nobody knows why</figcaption></figure>
<p><img id="locked" src="${LOCKED}" alt="locked"></p>
<p>Party time: <a href="${FULL}"><img id="party" src="${THUMB}" alt="party parrot"></a></p>
</body></html>`;

const shrug = gradientPng(240, 180);
const party = gradientPng(300, 200);
const thumb = gradientPng(60, 40);

declare const chrome: {
  tabs: { query(q: { url?: string }): Promise<Array<{ id?: number; url?: string }>> };
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1100, height: 760 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  worker.on("console", (m) => process.env.E2E_DEBUG && console.log("[worker]", m.text()));
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === PAGE) return route.fulfill({ contentType: "text/html", body: HTML });
    const cors = { "access-control-allow-origin": "*" };
    if (url === OPEN_CDN) return route.fulfill({ contentType: "image/png", headers: cors, body: shrug });
    if (url === FULL) return route.fulfill({ contentType: "image/png", headers: cors, body: party });
    if (url === THUMB) return route.fulfill({ contentType: "image/png", headers: cors, body: thumb });
    // No CORS header: the page may show it, the extension may not read it.
    if (url === LOCKED) return route.continue();
    return route.fulfill({ status: 404, body: "" });
  });

  const page = await context.newPage();
  await page.goto(PAGE);
  await page.locator("#party").waitFor();

  type Outcome = { ok: boolean; status?: string; error?: string; askAccess?: boolean };
  const menuClick = (info: Record<string, unknown>) =>
    worker.evaluate(async ({ info, page }) => {
      const [tab] = await chrome.tabs.query({ url: page });
      const handler = (globalThis as unknown as { __gonnakeepthisKeepClick: (i: unknown, t: unknown) => Promise<Outcome> }).__gonnakeepthisKeepClick;
      return handler({ frameId: 0, pageUrl: page, ...info }, tab);
    }, { info, page: PAGE });
  const toast = (p: Page) => p.locator("gonnakeepthis-toast .toast");

  // 1. A picture whose host allows the download.
  const first = await menuClick({ menuItemId: "gonnakeepthis-keep", srcUrl: OPEN_CDN, mediaType: "image" });
  assert.deepEqual({ ok: first.ok, status: first.status }, { ok: true, status: "saved" }, JSON.stringify(first));
  await toast(page).locator(".title", { hasText: KEPT }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, "keep-toast.png") });

  // 2. The same picture again.
  const again = await menuClick({ menuItemId: "gonnakeepthis-keep", srcUrl: OPEN_CDN, mediaType: "image" });
  assert.equal(again.status, "duplicate");
  await toast(page).locator(".title", { hasText: "Already in your library" }).waitFor();

  // 3. A thumbnail that links to its full-size file: the full one is kept.
  const linked = await menuClick({ menuItemId: "gonnakeepthis-keep", srcUrl: THUMB, mediaType: "image" });
  assert.equal(linked.status, "saved", JSON.stringify(linked));

  // 4. A host that refuses the extension: the page says why and the next click would ask.
  const locked = await menuClick({ menuItemId: "gonnakeepthis-keep", srcUrl: LOCKED, mediaType: "image" });
  assert.equal(locked.ok, false, JSON.stringify(locked));
  assert.equal(locked.askAccess, true, JSON.stringify(locked));
  await toast(page).locator(".sub", { hasText: "127.0.0.1" }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, "keep-toast-error.png") });

  // 5. The records carry the page's context.
  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  await library.locator(".grid .card img").nth(1).waitFor({ timeout: 15_000 });
  const records = await library.evaluate(async () => {
    const db: IDBDatabase = await new Promise((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const all = await new Promise<unknown[]>((ok, fail) => {
      const req = db.transaction("captures").objectStore("captures").getAll();
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    db.close();
    return all as Array<{ source: Record<string, unknown>; context: Record<string, unknown>; media: { width?: number } }>;
  });
  assert.equal(records.length, 2);
  const shrugRecord = records.find((r) => r.source.originalMediaUrl === OPEN_CDN);
  assert.ok(shrugRecord, "shrug kept");
  assert.deepEqual(shrugRecord.source, {
    site: "web",
    permalink: PAGE,
    originalMediaUrl: OPEN_CDN,
    community: "memes.example.test",
    author: "Ana Pop",
    nsfw: false,
  });
  assert.equal(shrugRecord.context.postTitle, "The best reactions of 2026");
  assert.equal(shrugRecord.context.caption, "For when the deploy works and nobody knows why");
  assert.equal(shrugRecord.context.mediaText, "cat shrugging");
  const partyRecord = records.find((r) => r.source.originalMediaUrl === FULL);
  assert.equal(partyRecord?.media.width, 300, "the full-size file, not the thumbnail");

  await library.locator(".grid .card-open").first().dblclick();
  await library.locator(".detail").waitFor();
  assert.match((await library.locator(".detail .origin").textContent()) ?? "", /Open the page on memes\.example\.test/);
  await library.waitForTimeout(600);
  await library.screenshot({ path: join(out, "keep-detail.png") });
  console.log("keep e2e passed; screenshots in", out);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
  lockedServer.close();
}
process.exit(failed ? 1 : 0);
