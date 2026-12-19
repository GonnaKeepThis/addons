/**
 * How long the add-on's worker takes to wake: Chrome stops it after 30 idle
 * seconds, so most shortcuts, keeps and alarms start it again, and every
 * millisecond of its start is paid each time.
 *
 * Measures a message's round trip to a stopped worker, for the built add-on
 * and for an empty extension on the same machine (what Chrome itself costs).
 * Fails when the add-on's own share passes BUDGET_MS. Measured 2026-12-18 on
 * a Linux CI runner: empty 7 ms, add-on 84 ms before two hundred cue patterns
 * were compiled lazily and the AI SDK left the worker, 47 ms after.
 *
 *   pnpm build && pnpm perf:wake
 */
import { chromium } from "playwright";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtExtension } from "../ext-dir";

/** The add-on's own share of a wake, over an empty extension's. */
const BUDGET_MS = 60;
const RUNS = 12;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

async function wake(dir: string, page = "options.html"): Promise<number> {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-wake-")), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const tab = await context.newPage();
    await tab.goto(`chrome-extension://${new URL(worker.url()).host}/${page}`);
    // Past the first start's own work (install, menus, the first passes).
    await tab.waitForTimeout(4000);
    const cdp = await context.newCDPSession(tab);
    await cdp.send("ServiceWorker.enable");
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      await cdp.send("ServiceWorker.stopAllWorkers");
      await tab.waitForTimeout(500);
      times.push(
        await tab.evaluate(async () => {
          const t = performance.now();
          // Any message wakes it; this one is answered at once.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (globalThis as any).chrome.runtime.sendMessage({ type: "gonnakeepthis/shortcuts" });
          return performance.now() - t;
        }),
      );
    }
    return median(times);
  } finally {
    await context.close();
  }
}

const empty = mkdtempSync(join(tmpdir(), "gonnakeepthis-empty-"));
writeFileSync(join(empty, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "empty", version: "1", background: { service_worker: "bg.js" }, options_page: "options.html" }));
writeFileSync(join(empty, "bg.js"), "chrome.runtime.onMessage.addListener((m, s, reply) => { reply(1); });");
writeFileSync(join(empty, "options.html"), "<!doctype html><title>empty</title>");

const floor = await wake(empty);
const ours = await wake(builtExtension("chrome"));
const share = ours - floor;
console.log(`worker wake: ${ours.toFixed(0)} ms (an empty extension: ${floor.toFixed(0)} ms), the add-on's share ${share.toFixed(0)} ms, budget ${BUDGET_MS} ms`);
if (share > BUDGET_MS) {
  console.error("Over budget: something the worker loads does heavy work when its module loads. Find it by timing the bundle's top-level statements.");
  process.exit(1);
}
