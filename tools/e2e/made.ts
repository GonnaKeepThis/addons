/**
 * A GIF made in the GIF maker is a picture like any other in the toolbar
 * popup and the sidebar: it plays on hover even when large (the old preview
 * cap was 8 MB), its corner actions show on hover, ↵ opens it in the library
 * (it has no web link of its own), and Alt+↵ never copies the video it was
 * cut from. Screenshots land in tools/e2e/out/made-*.png.
 *
 *   pnpm build && pnpm e2e:made
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
/** A 4-frame 160×120 GIF; padded in the page to over 8 MB with a comment block. */
const GIF = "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";
const VIDEO_URL = "https://v.redd.it/e2e/CMAF_720.mp4";

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1200, height: 900 },
  deviceScaleFactor: 2,
  permissions: ["clipboard-read", "clipboard-write"],
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const library = await context.newPage();
  await library.goto(`${base}/library.html`);
  await library.waitForLoadState("networkidle");
  await library.evaluate(seed, { gif: GIF, video: VIDEO_URL });
  await library.reload();
  await library.locator(".grid .card").nth(3).waitFor({ timeout: 20_000 });

  for (const [name, size] of [["popup", { width: 400, height: 600 }], ["sidepanel", { width: 360, height: 800 }]] as const) {
    const page = await context.newPage();
    await page.setViewportSize(size);
    await page.goto(`${base}/${name}.html`);
    const tile = page.locator('.finder-grid .tile:has(img[alt*="the cut"])');
    await tile.waitFor({ timeout: 15_000 });
    await tile.hover();
    // Plays: the moving original lies over the still.
    const live = tile.locator('img[aria-hidden="true"]');
    await live.waitFor({ timeout: 15_000 });
    assert.match((await live.getAttribute("src")) ?? "", /^data:image\/gif;base64,/, `${name}: the cut does not play`);
    // Corner actions show; a GIF carries no badge (nearly all are), the footer names it.
    const actions = tile.locator(".tile-actions");
    await page.waitForTimeout(250);
    assert.equal(await actions.evaluate((e) => getComputedStyle(e).opacity), "1", `${name}: no corner actions on hover`);
    assert.equal(await tile.locator(".badge").count(), 0, `${name}: a GIF tile carries no badge`);
    assert.match((await page.locator(".finder-facts").textContent()) ?? "", /GIF/, `${name}: the footer names the kind`);
    const hint = await page.locator(".finder-keys").textContent();
    assert.match(hint ?? "", /↵\s*Open/, `${name}: the footer should say ↵ Open for a made GIF (${hint})`);
    await page.screenshot({ path: join(out, `made-${name}.png`) });
    // Alt+↵ copies no link: there is none of its own.
    await page.evaluate(() => navigator.clipboard.writeText("before"));
    await page.keyboard.press("Alt+Enter");
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "before", `${name}: Alt+↵ copied something for a made GIF`);
    assert.match((await page.locator(".finder-note").textContent()) ?? "", /no web link/);
    // ↵ opens its page in the library.
    const opened = context.waitForEvent("page", { timeout: 5000 });
    await tile.click();
    const detail = await opened;
    assert.match(detail.url(), /library\.html\?item=made-cut/, `${name}: click did not open the library page (${detail.url()})`);
    await detail.locator(".overlay").waitFor({ timeout: 10_000 });
    await detail.close();
    console.log(`${name}: the cut plays, shows its actions, and opens in the library`);
    await page.close().catch(() => undefined);
  }
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: a few stills and a made GIF over 8 MB, cut from a video. */
async function seed({ gif, video }: { gif: string; video: string }) {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const put = (capture: object, contentHash: string, file: Blob) =>
    new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      tx.objectStore("captures").put(capture);
      tx.objectStore("files").put({ contentHash, file });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  const now = Date.now();
  const record = (id: string, i: number, file: Blob, media: object, source: object, title: string, extra: object = {}) => ({
    schemaVersion: 1,
    id,
    createdAt: new Date(now - i * 6e4).toISOString(),
    updatedAt: new Date(now - i * 6e4).toISOString(),
    media: { byteSize: file.size, ...media },
    source: { site: "reddit", community: "e2e", nsfw: false, ...source },
    context: { postTitle: title, replies: [] },
    user: { tags: ["made"], favourite: false },
    usage: { count: 0 },
    ...extra,
  });
  for (let i = 1; i < 4; i++) {
    const canvas = new OffscreenCanvas(200, 150);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = `hsl(${i * 90} 70% 50%)`;
    ctx.fillRect(0, 0, 200, 150);
    const file = await canvas.convertToBlob({ type: "image/png" });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    await put(
      { ...record(`still-${i}`, i, file, { mimeType: "image/png", width: 200, height: 150, animated: false }, { permalink: `https://www.reddit.com/r/e2e/comments/${i}/`, originalMediaUrl: `https://i.redd.it/still-${i}.png` }, `still ${i}`), contentHash },
      contentHash,
      file,
    );
  }
  // The GIF, padded with a comment extension right after its colour table, past the old 8 MB preview cap.
  const bytes = Uint8Array.from(atob(gif), (c) => c.charCodeAt(0));
  const gct = bytes[10]! & 0x80 ? 3 * 2 ** ((bytes[10]! & 7) + 1) : 0;
  const head = bytes.slice(0, 13 + gct);
  const blocks = Math.ceil((9 * 1024 * 1024) / 256);
  const comment = new Uint8Array(3 + blocks * 256);
  comment.set([0x21, 0xfe]);
  for (let b = 0; b < blocks; b++) comment[2 + b * 256] = 255;
  comment[comment.length - 1] = 0;
  const file = new Blob([head, comment, bytes.slice(13 + gct)], { type: "image/gif" });
  const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  const recipe = { startMs: 1000, endMs: 4000, fps: 15, width: 160, speed: 1, direction: "forward", plays: 0, colors: 256, dither: false, captions: [], stickers: [], format: "gif" };
  await put(
    {
      ...record("made-cut", 0, file, { mimeType: "image/gif", width: 160, height: 120, animated: true }, { permalink: "https://www.reddit.com/r/e2e/comments/video/", originalMediaUrl: video }, "the cut", {
        made: { recipe, madeAt: new Date(now).toISOString() },
      }),
      contentHash,
    },
    contentHash,
    file,
  );
  db.close();
}
