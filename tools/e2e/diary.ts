/**
 * The usage diary sees what it promises to see, in headless Chromium: the
 * install, the toolbar
 * popup as its own surface with an open and a close, the picture editor
 * opening and keeping (as a "maker" keep), and the diary's default switch
 * written down so another build of the same add-on keeps recording.
 *
 *   pnpm build && pnpm e2e:diary
 */
import { chromium, type Worker } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const extensionDir = builtExtension("chrome");

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

type Row = Record<string, unknown>;
let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const library = await context.newPage();
  await library.goto(`${base}/library.html`);
  await library.waitForLoadState("networkidle");
  const diary = async (): Promise<Row[]> => library.evaluate(readDiary);
  const waitFor = async (what: string, test: (rows: Row[]) => boolean) => {
    for (let i = 0; i < 50; i++) {
      const rows = await diary();
      if (test(rows)) return rows;
      await library.waitForTimeout(200);
    }
    throw new Error(`the diary never showed ${what}: ${JSON.stringify(await diary())}`);
  };

  // 1. Installed; the default switch is now written down.
  await waitFor("the install", (rows) => rows.some((r) => r.kind === "lifecycle" && r.what === "install"));
  const stored = await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { get(k: string): Promise<Record<string, unknown>> } } } }).chrome.storage.local.get("gonnakeepthis:diary"));
  assert.equal((stored["gonnakeepthis:diary"] as { enabled?: boolean } | undefined)?.enabled, true, "a developer install writes the diary's switch down");

  // 2. A picture to work with.
  await library.evaluate(seed);

  // 3. The toolbar popup: an open, a typed search, a close with its tally.
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 400, height: 600 });
  await popup.goto(`${base}/popup.html`);
  await popup.locator(".finder-grid .tile").first().waitFor({ timeout: 15_000 });
  await popup.getByLabel("Search your reactions").fill("cat on keyboard");
  await popup.waitForTimeout(600);
  await popup.close();
  const finder = (await waitFor("the popup's close", (rows) => rows.some((r) => r.kind === "finder" && r.phase === "close"))).filter((r) => r.kind === "finder");
  assert.deepEqual(finder.map((r) => `${r.surface}:${r.phase}`), ["popup:open", "popup:close"]);
  const close = finder[1]!;
  assert.ok((close.searches as number) >= 1 && close.typed === true && close.words === 3, `the close carries the tally: ${JSON.stringify(close)}`);
  assert.ok(!JSON.stringify(finder).includes("keyboard"), "no search words without the second switch");

  // 4. The editor: opened on a library item, a caption added, kept.
  const maker = await context.newPage();
  await maker.goto(`${base}/maker.html?id=diary-0`);
  await maker.locator("button.keep").waitFor({ timeout: 20_000 });
  await maker.locator("button.keep").click();
  const rows = await waitFor("the editor's keep", (r) => r.some((e) => e.kind === "keep" && e.via === "maker"));
  const editor = rows.filter((r) => r.kind === "editor");
  assert.ok(editor.some((r) => r.action === "open" && r.from === "item" && r.media === "still"), `editor open: ${JSON.stringify(editor)}`);
  assert.ok(editor.some((r) => r.action === "made" && r.format === "image" && (r.result === "saved" || r.result === "duplicate")), `editor made: ${JSON.stringify(editor)}`);

  const text = JSON.stringify(await diary());
  assert.ok(!text.includes("diary-0") && !text.includes(base.slice(19)), "no ids and no extension address in the diary");
  console.log("diary:", (await diary()).map((r) => `${r.kind}:${(r.what ?? r.action ?? r.phase ?? r.via ?? "") as string}`).join(" "));
  console.log("diary e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: the diary's rows, oldest first. */
function readDiary(): Promise<Array<Record<string, unknown>>> {
  return new Promise((done, fail) => {
    const open = indexedDB.open("gonnakeepthis-diary");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const req = open.result.transaction("events").objectStore("events").getAll();
      req.onsuccess = () => done(req.result as Array<Record<string, unknown>>);
      req.onerror = () => fail(req.error);
    };
  });
}

/** Runs in the library page: one still picture, written straight into the library's IndexedDB. */
async function seed() {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const canvas = new OffscreenCanvas(320, 240);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "hsl(200 70% 50%)";
  ctx.fillRect(0, 0, 320, 240);
  const file = await canvas.convertToBlob({ type: "image/png" });
  const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  const at = new Date().toISOString();
  const capture = {
    schemaVersion: 1,
    id: "diary-0",
    contentHash,
    createdAt: at,
    updatedAt: at,
    media: { mimeType: "image/png", byteSize: file.size, width: 320, height: 240, animated: false },
    source: { site: "reddit", permalink: "https://www.reddit.com/r/e2e/comments/1/pic/", originalMediaUrl: "https://i.redd.it/diary-0.png", community: "e2e", nsfw: false },
    context: { postTitle: "a picture", replies: [] },
    user: { tags: ["e2e"], favourite: false },
    usage: { count: 0 },
  };
  await new Promise<void>((ok, fail) => {
    const tx = db.transaction(["captures", "files"], "readwrite");
    tx.objectStore("captures").put(capture);
    tx.objectStore("files").put({ contentHash, file });
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
  });
  db.close();
}
