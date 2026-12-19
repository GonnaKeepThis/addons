/**
 * Importing a large hoard: a folder of N drawn pictures (photo-sized JPEGs
 * and PNGs, GIFs, in subfolders), picked in the library's import panel of
 * the built Chrome extension. Times the first import, the library's memory
 * during it, then the same folder again (a person re-running it after adding
 * a few files), and the same pile as one zip.
 *
 *   pnpm build && pnpm perf:import [N=1000]
 *
 * PROFILE=1 prints where the page spent the zip import.
 * Fails when a step goes over BUDGET (part of `pnpm full`).
 */
import { chromium } from "playwright";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { zipSync } from "fflate";
import { drawPile } from "./seed-scale";
import { builtExtension } from "../ext-dir";

const N = Number(process.argv[2] ?? 1000);
/** Fails above these (ms a file, MB of page heap); measured 5 / 1.2 / 7 ms and ~30 MB on a Linux CI runner. */
const BUDGET = { first: 15, again: 4, zip: 20, heapMB: 256 };
const over: string[] = [];
const extensionDir = resolve(process.env.SCALE_EXTENSION ?? builtExtension("chrome"));

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-import-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  await page.goto(`${base}/library.html`);
  const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-hoard-"));
  const t0 = Date.now();
  const paths = await drawPile(page, pile, N);
  const bytes = paths.reduce((s, p) => s + readFileSync(p).length, 0);
  console.log(`drew ${paths.length} files, ${(bytes / 1024 / 1024).toFixed(0)} MB, in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

  /** Picks the files in the import panel; seconds until Done, peak JS heap, and the tally. */
  const importPicked = async (files: string[]) => {
    await page.goto(`${base}/library.html`);
    const empty = page.getByRole("button", { name: "Import your memes" });
    await page.locator(".grid .card, button:has-text('Import your memes')").first().waitFor({ timeout: 30_000 });
    if (await empty.isVisible()) await empty.click();
    else {
      await page.getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: /Import Reddit saved posts, folders, zips/ }).click();
    }
    const panel = page.getByRole("dialog", { name: "Bring in your memes" });
    await panel.waitFor({ timeout: 10_000 });
    let peak = 0;
    const poll = setInterval(() => {
      void page
        .evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0)
        .then((h) => (peak = Math.max(peak, h)))
        .catch(() => undefined);
    }, 250);
    const cdp = process.env.PROFILE && files.length === 1 ? await context.newCDPSession(page) : undefined;
    if (cdp) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.start");
    }
    const start = Date.now();
    await panel.locator("input[multiple]").setInputFiles(files);
    await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 30 * 60_000 });
    const seconds = (Date.now() - start) / 1000;
    if (cdp) {
      const { profile } = (await cdp.send("Profiler.stop")) as { profile: { nodes: Array<{ id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }>; samples: number[]; timeDeltas: number[] } };
      const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      const parent = new Map<number, number>();
      for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
      const self = new Map<string, number>();
      const total = new Map<string, number>();
      const key = (id: number) => { const f = byId.get(id)!.callFrame; return `${f.functionName || "(anon)"} ${f.url.split("/").at(-1)}:${f.lineNumber}`; };
      profile.samples.forEach((id, i) => {
        const dt = profile.timeDeltas[i]! / 1000;
        self.set(key(id), (self.get(key(id)) ?? 0) + dt);
        const seen = new Set<string>();
        for (let at: number | undefined = id; at; at = parent.get(at)) { const k = key(at); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) ?? 0) + dt); } }
      });
      for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log("self", v.toFixed(0).padStart(7), k);
      for (const [k, v] of [...total].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log("tot ", v.toFixed(0).padStart(7), k);
    }
    clearInterval(poll);
    const tally = (await panel.locator(".import-done .tally").innerText()).replace(/\s+/g, " ");
    await panel.getByRole("button", { name: "Done" }).click();
    return { seconds, peakMB: Math.round(peak / 1024 / 1024), tally };
  };

  const first = await importPicked(paths);
  console.log(`first import:  ${first.seconds.toFixed(1)} s (${((first.seconds * 1000) / N).toFixed(0)} ms a file), peak heap ${first.peakMB} MB, ${first.tally}`);
  const again = await importPicked(paths);
  console.log(`same folder again: ${again.seconds.toFixed(1)} s, peak heap ${again.peakMB} MB, ${again.tally}`);
  const zip = join(pile, "..", `hoard-${N}.zip`);
  writeFileSync(zip, zipSync(Object.fromEntries(paths.map((p) => [`hoard/${relative(pile, p)}`, readFileSync(p)])), { level: 0 }));
  const zipped = await importPicked([zip]);
  const perFile = (r: { seconds: number }) => (r.seconds * 1000) / N;
  if (perFile(first) > BUDGET.first) over.push(`first import ${perFile(first).toFixed(1)} ms a file (budget ${BUDGET.first})`);
  if (perFile(again) > BUDGET.again) over.push(`same folder again ${perFile(again).toFixed(1)} ms a file (budget ${BUDGET.again})`);
  if (perFile(zipped) > BUDGET.zip) over.push(`zip ${perFile(zipped).toFixed(1)} ms a file (budget ${BUDGET.zip})`);
  for (const r of [first, again, zipped]) if (r.peakMB > BUDGET.heapMB) over.push(`page heap ${r.peakMB} MB (budget ${BUDGET.heapMB})`);
  console.log(`as one zip (${(readFileSync(zip).length / 1024 / 1024).toFixed(0)} MB, all known): ${zipped.seconds.toFixed(1)} s, peak heap ${zipped.peakMB} MB, ${zipped.tally}`);
} finally {
  await context.close();
}
if (over.length) {
  console.error(`Import over budget at ${N} files:\n  ${over.join("\n  ")}`);
  process.exit(1);
}
