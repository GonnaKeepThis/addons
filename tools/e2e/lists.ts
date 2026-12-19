/**
 * Every list of pictures keeps its tiles apart: the library grid, the
 * toolbar popup, the sidebar, the command bar's pictures and the on-page
 * picker (in its shadow root), each with more pictures than fit, in a
 * scroller of limited height. A tile that overlaps another, or a square tile
 * squashed flat, fails. Firefox once squashed aspect-ratio tiles this way;
 * the tiles are now squared by padding, and this guards the shape in
 * Chromium (Firefox: `pnpm e2e:firefox`).
 *
 *   pnpm build && pnpm e2e:lists
 */
import { chromium, type Page } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
const PAGE = "https://www.reddit.com/r/e2e/comments/lists/reply/"; // a site the extension already reaches
const COUNT = 36;

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
await context.route(`${PAGE}**`, (route) =>
  route.fulfill({ contentType: "text/html", body: `<!doctype html><title>reply</title><body style="padding:40px"><textarea id="box" rows="4" cols="60"></textarea></body>` }),
);

/** Fails when two tiles overlap, or (square) a tile is much shorter than wide. */
async function checkTiles(where: string, rects: Array<{ x: number; y: number; w: number; h: number }>, square: boolean) {
  assert.ok(rects.length >= 8, `${where}: only ${rects.length} tiles to check`);
  for (const [i, a] of rects.entries()) {
    if (square) assert.ok(a.h >= a.w * 0.9, `${where}: tile ${i} is squashed (${a.w.toFixed(0)}×${a.h.toFixed(0)})`);
    for (const b of rects.slice(i + 1)) {
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(overlapX <= 2 || overlapY <= 2, `${where}: tiles overlap (${JSON.stringify(a)} and ${JSON.stringify(b)})`);
    }
  }
  console.log(`${where}: ${rects.length} tiles, none overlapping`);
}
const rectsOf = (page: Page, selector: string) =>
  page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }), selector);

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;

  const library = await context.newPage();
  await library.goto(`${base}/library.html`);
  await library.waitForLoadState("networkidle");
  await library.evaluate(seed, COUNT);
  await library.reload();
  await library.locator(".grid .card").nth(11).waitFor({ timeout: 20_000 });
  await checkTiles("library", await rectsOf(library, ".grid .card"), false);

  // The command bar's pictures.
  await library.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  await library.getByRole("dialog", { name: "Commands and search" }).getByRole("textbox").fill("pic");
  await library.locator(".command-row.picture").nth(2).waitFor();
  // Layout boxes, not screen boxes: the bar sits tilted like a sticker.
  const rows = await library.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".command-row")].map((e) => ({ x: 0, y: e.offsetTop, w: 1, h: e.offsetHeight })),
  );
  assert.ok(rows.length >= 3);
  for (const [i, a] of rows.entries()) for (const b of rows.slice(i + 1)) assert.ok(Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) <= 1, "command bar: rows overlap");
  console.log(`command bar: ${rows.length} rows, none overlapping`);
  await library.keyboard.press("Escape");

  // The toolbar popup and the sidebar, at their real sizes.
  for (const [name, size] of [["popup", { width: 400, height: 600 }], ["sidepanel", { width: 360, height: 800 }]] as const) {
    const page = await context.newPage();
    await page.setViewportSize(size);
    await page.goto(`${base}/${name}.html`);
    await page.locator(".finder-grid .tile").nth(11).waitFor({ timeout: 15_000 });
    await checkTiles(name, await rectsOf(page, ".finder-grid .tile"), true);
    await page.screenshot({ path: join(out, `lists-${name}.png`) });
    await page.close();
  }

  // The on-page picker, in its shadow root, under a reply box.
  const page = await context.newPage();
  await page.goto(PAGE);
  await page.bringToFront();
  await page.locator("#box").focus();
  await worker.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chrome = (globalThis as any).chrome;
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t: { url?: string }) => t.url?.includes("/comments/lists/")) ?? tabs.at(-1);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
  });
  // The picker's shadow root is closed; content scripts can still open it with chrome.dom.
  await worker.evaluate("globalThis.__name = (f) => f");
  const readTiles = () =>
    worker.evaluate(async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chrome = (globalThis as any).chrome;
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t: { url?: string }) => t.url?.includes("/comments/lists/"));
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const root = (globalThis as any).chrome.dom.openOrClosedShadowRoot(document.querySelector("gonnakeepthis-picker"));
          return [...(root?.querySelectorAll(".tile") ?? [])].map((e: Element) => {
            const r = e.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height };
          });
        },
      });
      return result.result as Array<{ x: number; y: number; w: number; h: number }>;
    });
  for (let i = 0; i < 50 && (await readTiles()).length < 12; i++) await page.waitForTimeout(200);
  await page.waitForTimeout(400); // past the panel's opening animation
  await page.screenshot({ path: join(out, "lists-picker.png") });
  await checkTiles("picker", await readTiles(), true);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: n plain pictures, each a different colour, titled "pic N". */
async function seed(n: number) {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const canvas = new OffscreenCanvas(320, 240 + (i % 3) * 40);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 60px sans-serif";
    ctx.fillText(String(i), 40, 120);
    const file = await canvas.convertToBlob({ type: "image/png" });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 6e4).toISOString();
    const capture = {
      schemaVersion: 1,
      id: `list-${i}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: "image/png", byteSize: file.size, width: canvas.width, height: canvas.height, animated: false },
      source: { site: "reddit", permalink: `https://www.reddit.com/r/e2e/comments/${i}/pic/`, originalMediaUrl: `https://i.redd.it/list-${i}.png`, community: "e2e", nsfw: false },
      context: { postTitle: `pic ${i}`, replies: [] },
      user: { tags: ["list"], favourite: false },
      usage: { count: 0 },
    };
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      tx.objectStore("captures").put(capture);
      tx.objectStore("files").put({ contentHash, file });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  }
  db.close();
}
