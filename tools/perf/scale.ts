/**
 * Does it hold at 5,000 pictures? Seeds a large drawn library (seed-scale.ts)
 * into the built Chrome extension, then times what a person waits for, in
 * the picker on a page, the popup and the library, and fails when a number
 * goes over its budget.
 *
 *   pnpm build && pnpm perf:scale [N=5000] [--runs 7] [--no-budget]
 *
 *   --keep <dir>  seed once into <dir> and reuse it (while tuning)
 *   --only picker|popup|library
 *   --blob-thumbs  store thumbnails as Blobs, as older builds did
 *   SCALE_EXTENSION=<dir>  measure another build (before/after)
 *
 * Times are medians of several runs, painted frames included (each ends on
 * the frame where the tiles are on screen). "worker asleep": the extension's
 * service worker was stopped first, as Chrome does after 30 s idle, so the
 * library is read from disk again; that is the usual case when the picker is
 * opened a few times an hour.
 */
import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { seedScaleLibrary } from "./seed-scale";
import { builtExtension } from "../ext-dir";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string, fallback: number) => {
  const at = args.indexOf(name);
  return at >= 0 ? Number(args[at + 1]) : fallback;
};
const N = Number(args.find((a, i) => /^\d+$/.test(a) && !args[i - 1]?.startsWith("--")) ?? 5000);
const RUNS = option("--runs", 7);
const root = resolve(import.meta.dirname, "../..");
// SCALE_EXTENSION: another build to measure (an older checkout's .output/chrome-mv3), for before/after numbers.
const extensionDir = resolve(process.env.SCALE_EXTENSION ?? builtExtension("chrome"));
const PAGE = "https://www.reddit.com/r/perf/comments/scale/reply/";
const TILES = 12;
/** A count line that says the search narrowed the library: "312 of 5000". */
const NARROWED = String.raw`^(\d+) of (?!\1$)\d+$`;

/**
 * Cloud runners differ: the same build measured 750 ms and 1,175 ms for the library's first
 * screen on two of them. Budgets hold for the machine they were set on, where the yardstick
 * below takes YARDSTICK_MS; a slower machine gets budgets that much larger, never smaller.
 */
const YARDSTICK_MS = 35;
let speed = { ms: YARDSTICK_MS, factor: 1 };

/**
 * What a person should never wait longer than, in ms, at 5,000 pictures, in
 * headless Chromium on a Linux CI runner (a recent laptop is faster). The picker's 200 ms
 * is the product's promise; the rest keep their surfaces from sliding back.
 */
export const BUDGETS: Record<string, number> = {
  // The promise: open and searchable in a fifth of a second.
  "picker: open (worker awake)": 200,
  "picker: keystroke to results": 200,
  "picker: next keystroke": 200,
  // Chrome stops an idle worker after 30 s, so most opens start it again. Starting it and
  // injecting the picker cost ~190 ms at any size (measured at 300 pictures); the shortcut's
  // own head start (prepare()) is not counted here, so this is the worst case.
  "picker: open (worker asleep)": 350,
  "popup: open to tiles": 200,
  "popup: keystroke to results": 200,
  // A whole page with React and its fonts: ~460 ms at 300 pictures.
  "library: first screen": 1000,
  "library: keystroke to results": 200,
  "library: scroll to next page": 250,
};

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const results = new Map<string, number[]>();
const note = (name: string, ms: number) => results.set(name, [...(results.get(name) ?? []), ms]);

// --keep <dir>: seed once into that profile and reuse it on later runs (while tuning).
const keep = args.includes("--keep") ? resolve(args[args.indexOf("--keep") + 1]!) : undefined;
const profileDir = keep ?? mkdtempSync(join(tmpdir(), "gonnakeepthis-scale-"));
const reuse = !!keep && existsSync(join(profileDir, `seeded-${N}`));
// Chrome keeps the worker's script in the profile: drop it, or a reused profile runs the old build.
if (reuse) rmSync(join(profileDir, "Default/Service Worker"), { recursive: true, force: true });
const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
await context.route(`${PAGE}**`, (route) =>
  route.fulfill({ contentType: "text/html", body: `<!doctype html><title>reply</title><body style="padding:40px"><textarea id="box" rows="4" cols="60"></textarea></body>` }),
);

let failed = false;
try {
  let worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  // The driver: an extension page that can inject into the reply page without waking the worker.
  const driver = await context.newPage();
  await driver.goto(`${base}/library.html`);
  await driver.waitForLoadState("networkidle");
  if (!reuse) {
    const seeded = await seedScaleLibrary(driver, N, Date.now(), flag("--blob-thumbs"));
    console.log(`seeded ${seeded.n} pictures (${JSON.stringify(seeded.kinds)}), ${(seeded.bytes / 1024 / 1024).toFixed(0)} MB, in ${(seeded.ms / 1000).toFixed(1)} s`);
    if (keep) writeFileSync(join(profileDir, `seeded-${N}`), "");
  }
  await driver.goto(`${base}/options.html`);
  speed = await machineSpeed(driver);
  console.log(`machine: ${speed.ms.toFixed(0)} ms on the yardstick (reference ${YARDSTICK_MS}), budgets x ${speed.factor.toFixed(2)}`);

  const cdp = await context.newCDPSession(driver);
  await cdp.send("ServiceWorker.enable");
  const stopWorker = async () => {
    await cdp.send("ServiceWorker.stopAllWorkers");
    await driver.waitForTimeout(300);
  };

  /** Injects the picker into the reply tab from the driver page; ms until TILES tiles are painted. */
  const openPicker = () =>
    driver.evaluate(
      async ({ url, tiles }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chrome = (globalThis as any).chrome;
        const tab = (await chrome.tabs.query({})).find((t: { url?: string }) => t.url?.startsWith(url));
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          args: [tiles],
          func: (want: number) => {
            (globalThis as unknown as { __name?: unknown }).__name ??= (f: unknown) => f;
            const g = globalThis as unknown as { __perfAt?: number };
            delete g.__perfAt;
            const tick = () => {
              const host = document.querySelector("gonnakeepthis-picker");
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const root = host && (globalThis as any).chrome.dom.openOrClosedShadowRoot(host);
              const panel = root?.querySelector(".panel");
              // This session's answer: the old session's tiles must not count.
              if (panel && !panel.hidden && panel.dataset.shown && root.querySelectorAll(".tile img").length >= want) g.__perfAt = Date.now();
              else requestAnimationFrame(tick);
            };
            const host = document.querySelector("gonnakeepthis-picker");
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const count = host && (globalThis as any).chrome.dom.openOrClosedShadowRoot(host)?.querySelector(".count");
            if (count) count.textContent = "";
            requestAnimationFrame(tick);
          },
        });
        const start = Date.now();
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
        for (let i = 0; i < 2000; i++) {
          const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => (globalThis as unknown as { __perfAt?: number }).__perfAt });
          if (r.result) return r.result - start;
          await new Promise((ok) => setTimeout(ok, 5));
        }
        throw new Error("the picker never showed its tiles");
      },
      { url: PAGE, tiles: TILES },
    );

  /** Types `text` into the open picker; ms from the input event until the count line says what was found and the frame is painted. */
  const typeInPicker = (text: string) =>
    driver.evaluate(
      async ({ url, text }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chrome = (globalThis as any).chrome;
        const tab = (await chrome.tabs.query({})).find((t: { url?: string }) => t.url?.startsWith(url));
        const [r] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          args: [text],
          func: (typed: string) =>
            new Promise<number>((ok) => {
              const host = document.querySelector("gonnakeepthis-picker")!;
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const root = (globalThis as any).chrome.dom.openOrClosedShadowRoot(host) as ShadowRoot;
              const input = root.querySelector("input")!;
              const count = root.querySelector(".count")!;
              count.textContent = "";
              const start = performance.now();
              input.value = typed;
              input.dispatchEvent(new Event("input", { bubbles: true }));
              const tick = () => {
                if (/match|close/.test(count.textContent ?? "")) requestAnimationFrame(() => ok(performance.now() - start));
                else requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
            }),
        });
        return r.result as number;
      },
      { url: PAGE, text },
    );

  const time = async (name: string, run: () => Promise<number>) => note(name, await run());

  const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
  const doing = (part: string) => !only || only === part;
  // The picker on a page.
  for (let run = 0; doing("picker") && run < RUNS; run++) {
    const page = await context.newPage();
    await page.goto(PAGE);
    await page.locator("#box").focus();
    await stopWorker();
    await time("picker: open (worker asleep)", openPicker);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    await time("picker: open (worker awake)", openPicker);
    await time("picker: keystroke to results", () => typeInPicker(["s", "w", "f", "c", "d", "p", "a"][run % 7]!));
    await time("picker: next keystroke", () => typeInPicker(["sa", "wh", "fa", "cr", "de", "pa", "ap"][run % 7]!));
    await page.keyboard.press("Escape");
    await page.close();
  }
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));

  // The popup (the sidebar is the same page).
  for (let run = 0; doing("popup") && run < RUNS; run++) {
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
    await page.waitForFunction(() => (globalThis as unknown as { __perfAt?: number }).__perfAt, undefined, { timeout: 30_000 });
    note("popup: open to tiles", await page.evaluate(() => (globalThis as unknown as { __perfAt: number }).__perfAt));
    note("popup: keystroke to results", await page.evaluate(settle, { action: `type:${["s", "w", "f", "c", "d", "p", "a"][run % 7]}`, root: ".finder-grid", until: [".finder-count", NARROWED] as [string, string] }));
    await page.close();
  }

  // The library.
  for (let run = 0; doing("library") && run < Math.min(RUNS, 5); run++) {
    const page = await context.newPage();
    await page.addInitScript((want: number) => {
      const tick = () => {
        const imgs = [...document.querySelectorAll<HTMLImageElement>(".grid .card img")];
        if (imgs.length >= want && imgs.slice(0, want).every((i) => i.complete && i.naturalWidth > 0)) (globalThis as unknown as { __perfAt: number }).__perfAt = performance.now();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, TILES);
    await page.goto(`${base}/library.html`);
    await page.waitForFunction(() => (globalThis as unknown as { __perfAt?: number }).__perfAt, undefined, { timeout: 60_000 });
    note("library: first screen", await page.evaluate(() => (globalThis as unknown as { __perfAt: number }).__perfAt));
    // A person looks before typing; the text index is built in that moment.
    await page.waitForTimeout(800);
    note("library: keystroke to results", await page.evaluate(settle, { action: `type:${["s", "w", "f", "c", "d"][run % 5]}`, root: ".grid", until: [".count-pill", NARROWED] as [string, string] }));
    await page.evaluate(settle, { action: "type:", root: ".grid" });
    note("library: scroll to next page", await page.evaluate(settle, { action: "scroll", root: ".grid" }));
    if (run === 0) {
      const heap = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0);
      console.log(`library page JS heap: ${(heap / 1024 / 1024).toFixed(0)} MB`);
    }
    await page.close();
  }
  const workerHeap = await worker.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0).catch(() => 0);
  if (workerHeap) console.log(`worker JS heap: ${(workerHeap / 1024 / 1024).toFixed(0)} MB`);

  const rows = [...results].map(([name, xs]) => {
    const m = Math.round(median(xs));
    const budget = BUDGETS[name] === undefined ? undefined : Math.round(BUDGETS[name] * speed.factor);
    const over = budget !== undefined && m > budget;
    if (over) failed = true;
    return { step: name, median: m, min: Math.round(Math.min(...xs)), max: Math.round(Math.max(...xs)), budget: budget ?? "", ok: over ? "OVER" : "ok" };
  });
  console.table(rows);
  const out = join(root, "tools/perf/out");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `scale-${N}.json`), JSON.stringify({ n: N, runs: RUNS, at: new Date().toISOString(), machine: speed, rows }, null, 2));
} finally {
  await context.close();
}
if (failed && !flag("--no-budget")) {
  console.error(`Over budget at ${N} pictures. See the header of tools/perf/scale.ts.`);
  process.exit(1);
}

/**
 * Times a fixed piece of work in the page, like the library's own: thousands of records
 * cloned, turned to text and back, sorted and searched. The median of 9 runs.
 */
async function machineSpeed(page: Page): Promise<{ ms: number; factor: number }> {
  const ms = await page.evaluate(() => {
    const records = Array.from({ length: 5000 }, (_, i) => ({
      id: `item-${i}`,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      tags: ["one", "two", `tag-${i % 97}`],
      text: `a picture of something numbered ${i} with a caption that runs on for a while ${(i * 7919) % 10007}`,
      usage: { count: i % 13, recent: [i, i + 1, i + 2] },
    }));
    const times: number[] = [];
    let sink = 0;
    for (let run = 0; run < 9; run++) {
      const at = performance.now();
      const copy = structuredClone(records);
      const back = JSON.parse(JSON.stringify(copy)) as typeof records;
      back.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
      const words = new Map<string, number>();
      for (const r of back) for (const w of r.text.split(" ")) words.set(w, (words.get(w) ?? 0) + 1);
      sink += words.size + back.filter((r) => r.tags.includes(`tag-${run}`)).length;
      times.push(performance.now() - at);
    }
    (globalThis as unknown as { __sink: number }).__sink = sink;
    return times.sort((a, b) => a - b)[4]!;
  });
  return { ms, factor: Math.max(1, ms / YARDSTICK_MS) };
}

/** Runs in the page: performs the action, waits until the DOM under `root` stops changing for 100 ms; ms to the last change. */
async function settle({ action, root, until }: { action: string; root: string; until?: [string, string] }) {
  const at = action.indexOf(":");
  const kind = at < 0 ? action : action.slice(0, at);
  const arg = at < 0 ? "" : action.slice(at + 1);
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  let last = performance.now();
  const observer = new MutationObserver(() => (last = performance.now()));
  observer.observe(document.querySelector(root)?.parentElement ?? document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const before = until ? (document.querySelector(until[0])?.textContent ?? "") : "";
  const start = performance.now();
  last = start;
  if (kind === "type") {
    const el = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, arg);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } else window.scrollTo(0, document.body.scrollHeight);
  // Wait for the first change (a debounce may hold it), or for the line that says the results came; then for quiet.
  const deadline = start + 5000;
  if (until) {
    // Results are in when the count line changes to say how many matched; React draws the grid in the same commit.
    const text = () => document.querySelector(until[0])?.textContent ?? "";
    const done = new RegExp(until[1]);
    while (!(text() !== before && done.test(text().trim())) && performance.now() < deadline) await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    observer.disconnect();
    return performance.now() - start;
  }
  while (last === start && performance.now() < deadline) await frames();
  while (performance.now() - last < 100) await frames();
  observer.disconnect();
  return last - start;
}
