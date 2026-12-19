/**
 * How fast a picker opens, and how much script it costs, in headless
 * Chromium against the built extension. Picks the renderer on numbers rather
 * than taste: the in-page picker (content-scripts/picker.js, injected on each
 * shortcut press) and the toolbar popup and sidebar (React, Finder).
 *
 *   pnpm build && pnpm perf:picker [N=200] [RUNS=15]
 *
 * In-page cold open: a fresh tab, the script injected, until the first 12
 * tiles are in the picker's shadow root (Date.now() on both ends, worker and
 * page share the clock). Warm: the same tab, closed with Esc and injected
 * again. Popup: page load until 12 tiles, from the page's own clock.
 */
import { chromium } from "playwright";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { builtExtension } from "../ext-dir";

const N = Number(process.argv[2] ?? 200);
const RUNS = Number(process.argv[3] ?? 15);
const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const PAGE = "https://www.reddit.com/r/perf/comments/picker/reply/";
const TILES = 12;

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const size = (file: string) => {
  const raw = readFileSync(file);
  return { raw: statSync(file).size, gz: gzipSync(raw, { level: 9 }).length };
};
/** The page's own script and every chunk it preloads. */
const pageScripts = (html: string) => {
  const text = readFileSync(join(extensionDir, html), "utf8");
  const files = [...text.matchAll(/(?:src|href)="(\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]!);
  return [...new Set(files)].map((f) => size(join(extensionDir, f))).reduce((a, b) => ({ raw: a.raw + b.raw, gz: a.gz + b.gz }), { raw: 0, gz: 0 });
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const spread = (xs: number[]) => `median ${median(xs).toFixed(0)} ms (min ${Math.min(...xs).toFixed(0)}, max ${Math.max(...xs).toFixed(0)}, n=${xs.length})`;

const picker = size(join(extensionDir, "content-scripts/picker.js"));
const popup = pageScripts("popup.html");
console.log(`in-page picker script: ${kb(picker.raw)} (${kb(picker.gz)} gzipped)`);
console.log(`popup/sidebar scripts: ${kb(popup.raw)} (${kb(popup.gz)} gzipped)`);

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-perf-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
await context.route(`${PAGE}**`, (route) =>
  route.fulfill({ contentType: "text/html", body: `<!doctype html><title>reply</title><body style="padding:40px"><textarea id="box" rows="4" cols="60"></textarea></body>` }),
);

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate("globalThis.__name = (f) => f");
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const library = await context.newPage();
  await library.goto(`${base}/library.html`);
  await library.waitForLoadState("networkidle");
  await library.evaluate(seed, N);
  console.log(`seeded ${N} pictures`);

  /** Injects the picker into the tab and returns ms until TILES tiles are in its shadow root. */
  const openInPage = () =>
    worker.evaluate(
      async ({ url, tiles }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chrome = (globalThis as any).chrome;
        const tab = (await chrome.tabs.query({})).find((t: { url?: string }) => t.url?.startsWith(url));
        // A watcher in the content scripts' world, where the closed shadow root can be opened.
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          args: [tiles],
          func: (want: number) => {
            // tsx names functions with a helper this world lacks.
            (globalThis as unknown as { __name?: unknown }).__name ??= (f: unknown) => f;
            const g = globalThis as unknown as { __perfAt?: number };
            delete g.__perfAt;
            const check = () => {
              const host = document.querySelector("gonnakeepthis-picker");
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const root = host && (globalThis as any).chrome.dom.openOrClosedShadowRoot(host);
              const panel = root?.querySelector(".panel");
              if (panel && !panel.hidden && root.querySelectorAll(".tile img").length >= want) {
                g.__perfAt = Date.now();
                return true;
              }
              return false;
            };
            const tick = () => {
              if (!check()) requestAnimationFrame(tick);
            };
            // Frames, not mutations: the tiles must be painted, not only built.
            requestAnimationFrame(tick);
          },
        });
        const start = Date.now();
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
        for (let i = 0; i < 400; i++) {
          const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => (globalThis as unknown as { __perfAt?: number }).__perfAt });
          if (r.result) return r.result - start;
          await new Promise((ok) => setTimeout(ok, 5));
        }
        throw new Error("the picker never showed its tiles");
      },
      { url: PAGE, tiles: TILES },
    );

  const cold: number[] = [];
  const warm: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const page = await context.newPage();
    await page.goto(PAGE);
    await page.bringToFront();
    await page.locator("#box").focus();
    cold.push(await openInPage());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(50);
    warm.push(await openInPage());
    await page.close();
  }
  console.log(`in-page picker, cold open: ${spread(cold)}`);
  console.log(`in-page picker, open again: ${spread(warm)}`);

  const pop: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const page = await context.newPage();
    await page.setViewportSize({ width: 400, height: 600 });
    await page.addInitScript((want: number) => {
      const tick = () => {
        if (document.querySelectorAll(".finder-grid .tile img[src]").length >= want) (globalThis as unknown as { __perfAt: number }).__perfAt = performance.now();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, TILES);
    await page.goto(`${base}/popup.html`);
    await page.waitForFunction(() => (globalThis as unknown as { __perfAt?: number }).__perfAt, undefined, { timeout: 15_000 });
    pop.push(await page.evaluate(() => (globalThis as unknown as { __perfAt: number }).__perfAt));
    await page.close();
  }
  console.log(`popup, load to tiles: ${spread(pop)}`);
} finally {
  await context.close();
}

/** Runs in the library page: n plain pictures, each a different colour. */
async function seed(n: number) {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const canvas = new OffscreenCanvas(320, 240);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
    ctx.fillRect(0, 0, 320, 240);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 60px sans-serif";
    ctx.fillText(String(i), 40, 120);
    const file = await canvas.convertToBlob({ type: "image/png" });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 6e4).toISOString();
    const capture = {
      schemaVersion: 1,
      id: `perf-${i}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: "image/png", byteSize: file.size, width: 320, height: 240, animated: false },
      source: { site: "reddit", permalink: `https://www.reddit.com/r/perf/comments/${i}/pic/`, originalMediaUrl: `https://i.redd.it/perf-${i}.png`, community: "perf", nsfw: false },
      context: { postTitle: `pic ${i}`, replies: [] },
      user: { tags: [`tag${i % 9}`], favourite: false },
      usage: { count: i % 5, ...(i % 5 ? { lastUsedAt: at } : {}) },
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
