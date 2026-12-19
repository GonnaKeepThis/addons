/**
 * Review shots of picture tiles with everything that can sit on them: type
 * badges (GIF, VIDEO, ANIM), use counts, the sent mark, corner actions, over
 * pictures that carry their own caption at the bottom and at the top, as
 * reaction GIFs and image macros do. In-page picker, popup and library, in
 * Day and Night. Not a check: it only leaves PNGs for review.
 *
 *   pnpm build && tsx tools/tile-shots.ts [outDir]
 */
import { chromium } from "playwright";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { builtExtension } from "./ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
  tabs: { query(q: { url: string }): Promise<Array<{ id: number }>> };
  scripting: { executeScript(o: { target: { tabId: number }; files: string[] }): Promise<unknown> };
};

const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "tools/e2e/out/tile-shots"));
mkdirSync(out, { recursive: true });
const PAGE = "https://chat.example/";
// A copy of the build that may run on the test page, since nothing can press the shortcut here.
const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
manifest.host_permissions.push(`${PAGE}*`);
writeFileSync(join(extensionDir, "manifest.json"), JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-tiles-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1100, height: 760 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const base = `chrome-extension://${new URL(worker.url()).host}`;
await context.route(PAGE, (route) =>
  route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><title>chat</title><body style="font:15px sans-serif;margin:40px"><p>they cancelled the gig again</p><textarea id="box" style="width:520px;height:60px"></textarea>`,
  }),
);

await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
const library = await context.newPage();
await library.goto(`${base}/library.html`);
await library.waitForLoadState("networkidle");
await library.evaluate(seed);

for (const look of ["day", "night"]) {
  await worker.evaluate((l) => chrome.storage.local.set({ look: l }), look);

  await library.reload();
  await library.waitForTimeout(1200);
  await library.screenshot({ path: join(out, `library-${look}.png`) });
  const card = library.locator(".card").nth(1);
  await card.hover();
  await library.waitForTimeout(400);
  await card.screenshot({ path: join(out, `library-card-hover-${look}.png`) });

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto(`${base}/popup.html`);
  await popup.waitForTimeout(1200);
  await popup.screenshot({ path: join(out, `popup-${look}.png`) });
  await popup.close();

  const page = await context.newPage();
  await page.goto(PAGE);
  await page.focus("#box");
  await worker.evaluate(async (u) => {
    const [tab] = await chrome.tabs.query({ url: u });
    await chrome.scripting.executeScript({ target: { tabId: tab!.id }, files: ["/content-scripts/picker.js"] });
  }, PAGE);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(out, `picker-${look}.png`) });
  await page.close();
}
await context.close();
console.log(`Shots in ${out}`);

/** Runs in the library page: pictures with their own captions, some moving, some used. */
async function seed(): Promise<void> {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const draw = async (bg: string, top: string, bottom: string) => {
    const c = new OffscreenCanvas(400, 400);
    const x = c.getContext("2d")!;
    x.fillStyle = bg;
    x.fillRect(0, 0, 400, 400);
    x.font = "bold 44px Impact, Arial Black, sans-serif";
    x.textAlign = "center";
    x.lineWidth = 6;
    x.strokeStyle = "#000";
    x.fillStyle = "#fff";
    for (const [text, y] of [
      [top, 56],
      [bottom, 380],
    ] as const) {
      if (!text) continue;
      x.strokeText(text, 200, y, 390);
      x.fillText(text, 200, y, 390);
    }
    return c.convertToBlob({ type: "image/png" });
  };
  const specs = [
    { bg: "#3d6b8f", top: "", bottom: "I'M NOT EVEN MAD", type: "image/gif", animated: true, used: 7 },
    { bg: "#8f3d5b", top: "WHEN THE BUILD", bottom: "FINALLY PASSES", type: "image/gif", animated: true, used: 2 },
    { bg: "#4a7d3a", top: "", bottom: "THIS IS FINE", type: "video/mp4", animated: true, used: 0 },
    { bg: "#7d6a3a", top: "NOBODY:", bottom: "ABSOLUTELY NOBODY", type: "image/webp", animated: true, used: 1 },
    { bg: "#555", top: "", bottom: "SURE, JAN", type: "image/png", animated: false, used: 3 },
    { bg: "#2f6f6f", top: "", bottom: "WELL THAT ESCALATED", type: "image/gif", animated: true, used: 0 },
  ];
  const now = Date.now();
  for (const [i, s] of specs.entries()) {
    const png = await draw(s.bg, s.top, s.bottom);
    // The tiles draw the bytes; the stored type is what the badge reads.
    const file = new Blob([await png.arrayBuffer()], { type: s.type === "video/mp4" ? "image/png" : s.type });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 60_000).toISOString();
    const capture = {
      schemaVersion: 1,
      id: `tile-${i}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: s.type, byteSize: file.size, width: 400, height: 400, animated: s.animated },
      source: { site: "reddit", permalink: `https://www.reddit.com/r/reactiongifs/comments/${i}/x/`, originalMediaUrl: `https://i.redd.it/tile-${i}`, community: "reactiongifs", nsfw: false },
      context: { postTitle: s.bottom.toLowerCase(), replies: [] },
      user: { tags: [s.bottom.toLowerCase()], favourite: i === 1 },
      usage: s.used ? { count: s.used, lastUsedAt: at, recent: [{ at }] } : { count: 0 },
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
