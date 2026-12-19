/**
 * Exporting and importing a big library: N drawn pictures plus a few large
 * videos, in the built Chrome extension. Exports everything from the
 * library page's menu, then imports that zip into an empty library in a
 * second profile, and watches the page's memory (JS heap plus ArrayBuffer
 * backing stores) all along. Memory must stay flat: well under the size of
 * the library, whatever the size of the library.
 *
 *   pnpm build && pnpm perf:export [N=5000] [--videos 4] [--video-mb 50]
 *
 * Fails when a step goes over BUDGET (part of `pnpm full`).
 */
import { chromium, type BrowserContext, type Page } from "playwright";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { builtExtension } from "../ext-dir";
import { seedScaleLibrary } from "./seed-scale";
import { scaleRecord } from "./scale-records";
import { CAPTURE_SCHEMA_VERSION } from "../../packages/core/src/capture";

const args = process.argv.slice(2);
const option = (name: string, fallback: number) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const N = Number(args.find((a) => /^\d+$/.test(a)) ?? 5000);
const VIDEOS = option("--videos", 4);
const VIDEO_MB = option("--video-mb", 50);
/**
 * Peak page memory over the page's at the start, in MB. Measured at 5,000
 * pictures + 4 x 50 MB videos (365 MB) on a Linux CI runner: export +130,
 * import +154. Before streaming, the same run took +1,106 and +933: the whole
 * library in memory at once.
 */
const BUDGET = { exportMB: 300, importMB: 300 };
const extensionDir = resolve(process.env.SCALE_EXTENSION ?? builtExtension("chrome"));

const open = async () => {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-export-")), {
    channel: "chromium",
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  // tsx names functions with a helper the page does not have.
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  page.on("crash", () => console.error("the library page crashed"));
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.goto(`${base}/library.html`);
  return { context, base, page };
};

/** Polls the page's memory (heap + ArrayBuffers) while `run` runs; returns the peak over the start, in MB. */
async function peakDuring(context: BrowserContext, page: Page, run: () => Promise<void>): Promise<number> {
  const cdp = await context.newCDPSession(page);
  const sample = async () => {
    const u = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number; backingStorageSize?: number };
    return u.usedSize + (u.backingStorageSize ?? 0);
  };
  await cdp.send("HeapProfiler.collectGarbage").catch(() => undefined);
  const start = await sample();
  let peak = start;
  let running = true;
  const poll = (async () => {
    while (running) {
      peak = Math.max(peak, await sample().catch(() => 0));
      await new Promise((ok) => setTimeout(ok, 100));
    }
  })();
  try {
    await run();
  } finally {
    running = false;
    await poll;
  }
  return Math.round((peak - start) / 1024 / 1024);
}

/** Runs in the page: a few big "videos" (random bytes in an MP4 box), stored like a keep stores them. */
async function writeBigVideos({ records, mb }: { records: Array<Record<string, any>>; mb: number }) {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  for (const record of records) {
    const bytes = new Uint8Array(mb * 1024 * 1024);
    for (let at = 0; at < bytes.length; at += 65536) crypto.getRandomValues(bytes.subarray(at, Math.min(at + 65536, bytes.length)));
    const file = new Blob([bytes], { type: "video/mp4" });
    record.contentHash = hex(await crypto.subtle.digest("SHA-256", bytes));
    record.media = { ...record.media, mimeType: "video/mp4", byteSize: file.size, width: 640, height: 360 };
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      tx.objectStore("captures").put(record);
      tx.objectStore("files").put({ contentHash: record.contentHash, file });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  }
  db.close();
}

const over: string[] = [];
const out = mkdtempSync(join(tmpdir(), "gonnakeepthis-export-zip-"));
const zipPath = join(out, "library.zip");
let exported = 0;

// 1. A big library, exported from the library page.
{
  const { context, base, page } = await open();
  try {
    const t0 = Date.now();
    const seeded = await seedScaleLibrary(page, N);
    const now = Date.now();
    const videos = Array.from({ length: VIDEOS }, (_, v) => {
      const r = scaleRecord(N + v, N + VIDEOS, now, CAPTURE_SCHEMA_VERSION, { contentHash: "", mimeType: "", byteSize: 0, width: 1, height: 1 }) as Record<string, any>;
      return { ...r, id: `big-video-${v}` };
    });
    await page.evaluate(writeBigVideos, { records: videos, mb: VIDEO_MB });
    const libraryMB = Math.round((seeded.bytes + VIDEOS * VIDEO_MB * 1024 * 1024) / 1024 / 1024);
    console.log(`library: ${N} pictures + ${VIDEOS} videos of ${VIDEO_MB} MB, ~${libraryMB} MB, made in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

    await page.goto(`${base}/library.html`);
    await page.locator(".grid .card").first().waitFor({ timeout: 60_000 });
    const started = Date.now();
    const peak = await peakDuring(context, page, async () => {
      const download = page.waitForEvent("download", { timeout: 30 * 60_000 });
      download.catch(() => undefined);
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: /Export everything as a zip/ }).click();
      await (await download).saveAs(zipPath);
    });
    exported = statSync(zipPath).size;
    console.log(`export: ${((Date.now() - started) / 1000).toFixed(1)} s, zip ${Math.round(exported / 1024 / 1024)} MB, peak page memory +${peak} MB`);
    if (peak > BUDGET.exportMB) over.push(`export page memory +${peak} MB (budget ${BUDGET.exportMB})`);
  } finally {
    await context.close();
  }
}

// 2. That zip into an empty library.
{
  const { context, page } = await open();
  try {
    await page.getByRole("button", { name: "Import your memes" }).click();
    const panel = page.getByRole("dialog", { name: "Bring in your memes" });
    await panel.waitFor({ timeout: 10_000 });
    const started = Date.now();
    const peak = await peakDuring(context, page, async () => {
      await panel.locator("input[multiple]").setInputFiles([zipPath]);
      await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 30 * 60_000 });
    });
    const tally = (await panel.locator(".import-done").innerText()).replace(/\s+/g, " ");
    const stored = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const req = indexedDB.open("gonnakeepthis-library");
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
      const count = (name: string) =>
        new Promise<number>((ok) => {
          const req = db.transaction(name).objectStore(name).count();
          req.onsuccess = () => ok(req.result);
        });
      const n = { captures: await count("captures"), files: await count("files") };
      db.close();
      return n;
    });
    console.log(`import: ${((Date.now() - started) / 1000).toFixed(1)} s, peak page memory +${peak} MB, ${stored.captures} records, ${stored.files} files (${tally})`);
    if (peak > BUDGET.importMB) over.push(`import page memory +${peak} MB (budget ${BUDGET.importMB})`);
    if (stored.captures !== N + VIDEOS) over.push(`import brought back ${stored.captures} of ${N + VIDEOS} records`);
  } finally {
    await context.close();
  }
}

if (over.length) {
  console.error(`Export/import at ${N} pictures:\n  ${over.join("\n  ")}`);
  process.exit(1);
}
