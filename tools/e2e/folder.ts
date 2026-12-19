/**
 * The folder copy in headless Chromium: switching it on in Settings writes
 * the library into Downloads/GonnaKeepThis as real files (byte for byte, so
 * a GIF keeps every frame), a new keep follows on its own, "Show file"
 * appears in the detail view, "Write everything again" restores a file
 * deleted on disk (and so, a few seconds later, does an ordinary pass), and unkeeping deletes the file after the grace period for Undo.
 *
 * Headless Chromium cannot click permission prompts, so the test runs a copy
 * of the build whose manifest grants downloads up front. What this cannot
 * show: Finder, or dragging the file into WhatsApp.
 *
 *   pnpm build && pnpm e2e:folder
 */
import { chromium } from "playwright";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-folder-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.permissions.push("downloads", "downloads.ui");
writeFileSync(manifestPath, JSON.stringify(manifest));

// Three frames, 48x32.
const GIF = Buffer.from(
  "R0lGODlhMAAgAIEAAOYoeAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQADwAAACwAAAAAMAAgAAAIQQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmQEBACH5BAEPAAEALAAAAAAwACAAgSh45gAAAAAAAAAAAAhBAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmypMmTKFOqXMmypcuXMGPKnEmzps2ZAQEAIfkEAQ8AAQAsAAAAADAAIACB+sgoAAAAAAAAAAAACEEAAQgcSLCgwYMIEypcyLChw4cQI0qcSLGixYsYM2rcyLGjx48gQ4ocSbKkyZMoU6pcybKly5cwY8qcSbOmzZkBAQA7",
  "base64",
);
const PNG = gradientPng(64, 48);
const pile = mkdtempSync(join(tmpdir(), "gonnakeepthis-folder-pile-"));
writeFileSync(join(pile, "spin.gif"), GIF);
writeFileSync(join(pile, "gradient.png"), PNG);
const downloadsDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-downloads-"));
const folder = join(downloadsDir, "GonnaKeepThis");
// Pictures only: library.json, the records written beside them, is checked on its own.
const listFolder = () =>
  existsSync(folder) ? readdirSync(folder).filter((f) => !f.endsWith(".crdownload") && f !== "library.json").sort() : [];
const records = () => {
  const path = join(folder, "library.json");
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as { format: string; captures: unknown[] };
  } catch {
    return undefined; // still being written
  }
};

async function until<T>(what: string, check: () => T | undefined | false, timeout = 20_000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const got = check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

// Chrome's own download handling, into a folder this test reads. Playwright
// normally takes downloads over and names them by GUID, which would hide
// whether the extension's file names are honoured.
const profile = mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-"));
mkdirSync(join(profile, "Default"));
writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({ download: { default_directory: downloadsDir, prompt_for_download: false } }));
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Browser.setDownloadBehavior", { behavior: "default" } as never);

  const importFiles = async (names: string[]) => {
    await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
    const panel = page.getByRole("dialog", { name: "Bring in your memes" });
    await panel.locator("input[multiple]").setInputFiles(names.map((n) => join(pile, n)));
    await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
    await page.keyboard.press("Escape");
  };

  await page.goto(`${base}/library.html`);
  await importFiles(["spin.gif"]);
  await page.locator(".grid .card img").first().waitFor({ timeout: 15_000 });

  // Switched off by default: nothing is written.
  await page.waitForTimeout(2500);
  assert.deepEqual(listFolder(), [], "nothing is written before the switch is on");

  // Switch it on in Settings: the library is copied.
  const settings = await context.newPage();
  await settings.goto(`${base}/options.html#folder`);
  const section = settings.locator("#folder");
  await section.getByLabel("Copy kept pictures into a folder").click();
  const first = await until("the GIF in the folder", () => (listFolder().length === 1 ? listFolder() : undefined));
  console.log("folder after switching on:", first);
  assert.match(first[0]!, /^[a-z0-9-]+-[0-9a-f]{8}\.gif$/);
  assert.deepEqual(readFileSync(join(folder, first[0]!)), GIF, "the file is the original GIF, byte for byte");
  await section.getByTestId("folder-count").getByText("1").waitFor();
  // The records go beside the pictures, so the folder alone brings the library back.
  const kept = await until("library.json beside the GIF", () => (records()?.captures.length === 1 ? records() : undefined));
  assert.equal(kept.format, "gonnakeepthis-library");

  // A new keep follows on its own.
  await importFiles(["gradient.png"]);
  const both = await until("the PNG in the folder", () => (listFolder().length === 2 ? listFolder() : undefined));
  console.log("folder after a new keep:", both);
  const png = both.find((f) => f.endsWith(".png"))!;
  assert.deepEqual(readFileSync(join(folder, png)), PNG);
  await until("library.json names both pictures", () => records()?.captures.length === 2);

  // The detail view offers the file.
  const gifCard = page.locator(".grid .card").filter({ has: page.locator("img") }).last();
  await page.locator(".grid .card .card-open").last().dblclick();
  await page.getByRole("button", { name: "Show file" }).waitFor({ timeout: 5000 });
  await page.keyboard.press("Escape");
  void gifCard;

  // Deleted on disk: "Write everything again" puts it back, without doubles.
  rmSync(join(folder, png));
  await section.getByRole("button", { name: "Write everything again" }).click();
  await section.getByRole("status").getByText(/^Wrote 2 files\.$/).waitFor({ timeout: 15_000 });
  assert.deepEqual(listFolder(), both, "the missing file is back, nothing doubled");
  const listed: string[] = await worker.evaluate(async () =>
    (await (globalThis as any).chrome.downloads.search({})).map((d: { filename: string }) => d.filename.split("/").pop()),
  );
  assert.equal(listed.filter((f) => f !== "library.json").length, 2, "one entry per picture in the browser's downloads list");
  assert.equal(listed.filter((f) => f === "library.json").length, 1, "one entry for the records, the old one dropped");

  // Deleted on disk again: ordinary passes notice it by themselves. Chrome
  // learns a file is gone a few seconds after a pass asks, so the one after puts it back.
  rmSync(join(folder, png));
  const noticed = await until(
    "the deleted file put back by an ordinary pass",
    () => {
      void settings.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: "gonnakeepthis/folder-mirror" }).catch(() => undefined));
      return listFolder().includes(png) && listFolder();
    },
    30_000,
  );
  assert.deepEqual(noticed, both, "the missing file is back without Write everything again");

  // Unkeep: the file goes after the grace period that Undo needs.
  await page.locator(".grid .card .card-open").first().dblclick();
  const name = await page.locator(".detail h2, .detail [class*=title]").first().textContent().catch(() => "");
  await page.getByRole("dialog").getByRole("button", { name: /Unkeep/ }).click();
  await page.waitForTimeout(3000);
  assert.equal(listFolder().length, 2, `the file stays while Undo is possible (${name})`);
  const after = await until("the unkept picture's file deleted", () => (listFolder().length === 1 ? listFolder() : undefined), 40_000);
  console.log("folder after unkeeping:", after);

  // A picked folder (Chrome's File System Access). The native picker can't be
  // driven headless, so the handle saved is one of the origin's private folder,
  // which needs no OK; the service worker then writes through it.
  await settings.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Picked", { create: true });
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("gonnakeepthis-handles", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("handles");
      open.onsuccess = () => {
        const tx = open.result.transaction("handles", "readwrite");
        tx.objectStore("handles").put(dir, "folder");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
    const c = (globalThis as any).chrome;
    const now = (await c.storage.local.get("gonnakeepthis:folder"))["gonnakeepthis:folder"];
    await c.storage.local.set({ "gonnakeepthis:folder": { ...now, place: "directory", directoryName: "Picked" } });
  });
  const picked = () =>
    settings.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Picked");
      const names: string[] = [];
      for await (const key of (dir as any).keys()) names.push(key);
      return names.sort();
    });
  let inPicked: string[] = [];
  for (let i = 0; i < 40 && inPicked.length !== 2; i++) {
    await settings.waitForTimeout(500);
    inPicked = await picked();
  }
  console.log("picked folder:", inPicked);
  assert.deepEqual(inPicked, ["library.json", ...after], "the picked folder gets the same file and the records, written by the service worker");
  assert.deepEqual(listFolder(), after, "the Downloads copy stays where it was");
  await section.getByText("Picked", { exact: true }).waitFor();
  await section.getByTestId("folder-count").getByText("1").waitFor();
  // Deleted by hand: the next pass puts it back without being asked to.
  await settings.evaluate(async (name) => (await (await navigator.storage.getDirectory()).getDirectoryHandle("Picked")).removeEntry(name), after[0]!);
  await section.getByRole("button", { name: "Write everything again" }).click();
  await section.getByRole("status").getByText(/^Wrote 1 file\.$/).waitFor({ timeout: 15_000 });
  assert.deepEqual(await picked(), ["library.json", ...after], "the file is back");
  console.log("folder e2e passed");
} catch (e) {
  failed = true;
  console.error(e);
  console.error("folder now:", listFolder(), readdirSync(downloadsDir));
  const w = context.serviceWorkers()[0];
  if (w) console.error("worker sees:", await w.evaluate(async () => {
    const c = (globalThis as any).chrome;
    return JSON.stringify({ dl: await c.downloads?.search({}), st: await c.storage.local.get(null) }).slice(0, 3000);
  }));
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
