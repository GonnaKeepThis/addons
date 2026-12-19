/**
 * Taking from a video playing in a page (YouTube), in headless Chromium:
 * the Keep and GIF buttons on the player once YouTube is on under Sites;
 * Keep keeps the frame as a still that remembers the video and its second;
 * GIF opens the strip with the last five seconds marked, Esc leaves the
 * video where it was, Enter replays the bit and records it, and the maker
 * opens on it next to the page; Keep there keeps a GIF from the same video.
 * No network: the page and its video are answered locally.
 *
 *   pnpm build && pnpm e2e cut        (SHOTS=1 for Day and Night screenshots)
 */
import { chromium, type Page, type Worker } from "playwright";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const clip = readFileSync(join(import.meta.dirname, "fixtures/player.webm"));
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
const shots = !!process.env.SHOTS;
mkdirSync(out, { recursive: true });

// Nothing can press the browser's permission prompt here: a copy of the build grants YouTube up front.
const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
assert.ok(!JSON.stringify([manifest.host_permissions, manifest.permissions]).includes("youtube.com"), "YouTube must stay an optional permission in the build");
manifest.host_permissions.push("https://www.youtube.com/*");
writeFileSync(manifestPath, JSON.stringify(manifest));

const ID = "aqz-KE-bpKQ";
const PAGE = `https://www.youtube.com/watch?v=${ID}&list=PLx`;
const BODY = `<!doctype html><html><head><title>Big Buck Bunny - YouTube</title></head><body style="margin:0;background:#111">
<div id="movie_player" style="width:854px;height:480px;margin:40px"><video class="html5-main-video" muted playsinline style="width:100%;height:100%"></video><button class="ytp-play-button" style="position:absolute;left:60px;top:470px">play</button></div>
<script>
// Like YouTube's player: it keeps its own playing-or-paused and puts the element back to it,
// so a play() that did not come through its button stops again a moment later.
const v = document.querySelector("video");
let wanted = false;
document.querySelector(".ytp-play-button").addEventListener("click", () => { wanted = v.paused; wanted ? v.play() : v.pause(); });
v.addEventListener("play", () => setTimeout(() => { if (!wanted) v.pause(); }, 300));
fetch("/e2e-player.webm").then((r) => r.blob()).then((b) => { v.src = URL.createObjectURL(b); });
</script>
<ytd-watch-metadata><h1><yt-formatted-string>Big Buck Bunny 60fps</yt-formatted-string></h1><ytd-channel-name><a href="/@blender">Blender</a></ytd-channel-name></ytd-watch-metadata>
</body></html>`;

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } }; scripting: { getRegisteredContentScripts(): Promise<Array<{ id: string }>> } };

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, "--autoplay-policy=no-user-gesture-required"],
});

const library = async (worker: Worker) =>
  worker.evaluate(async () => {
    const db: IDBDatabase = await new Promise((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const captures = await new Promise<Array<{ source: { site: string; permalink: string; author?: string }; context: { postTitle?: string }; media: { mimeType: string }; made?: { recipe: { format: string; startMs: number } } }>>((ok, fail) => {
      if (!db.objectStoreNames.contains("captures")) return ok([]);
      const req = db.transaction("captures").objectStore("captures").getAll();
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    db.close();
    return captures.map((c) => ({ site: c.source.site, permalink: c.source.permalink, author: c.source.author, title: c.context.postTitle, mime: c.media.mimeType, format: c.made?.recipe.format }));
  });
const inStrip = (p: Page, sel: string) => p.evaluate((s) => document.querySelector("gonnakeepthis-cut")?.shadowRoot?.querySelector(s)?.textContent ?? null, sel);
const sticker = (p: Page, label: string) => p.locator("gonnakeepthis-video button", { hasText: label });
const videoTime = (p: Page) => p.evaluate(() => document.querySelector<HTMLVideoElement>("video.html5-main-video")!.currentTime);

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url.startsWith("https://www.youtube.com/watch")) return route.fulfill({ contentType: "text/html", body: BODY });
    if (url === "https://www.youtube.com/e2e-player.webm") return route.fulfill({ contentType: "video/webm", body: clip });
    return route.fulfill({ status: 404, body: "" });
  });

  // YouTube on under Sites: the worker registers the video script for it.
  await worker.evaluate(() => chrome.storage.local.set({ "gonnakeepthis:sites": ["youtube"] }));
  for (let i = 0; i < 50; i++) {
    const ids = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then((s) => s.map((x) => x.id)));
    if (ids.includes("site-youtube")) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const page = await context.newPage();
  page.on("console", (m) => process.env.DEBUG && console.log("page:", m.text()));
  await page.goto(PAGE);
  await page.evaluate(async () => {
    const v = document.querySelector<HTMLVideoElement>("video.html5-main-video")!;
    await new Promise((r) => (v.readyState >= 2 ? r(null) : v.addEventListener("loadeddata", r, { once: true })));
    v.currentTime = 8;
    await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
  });

  // 1. Over the player: Keep and GIF.
  await page.locator("#movie_player").hover();
  await sticker(page, "Keep").waitFor({ state: "visible", timeout: 10_000 });
  await sticker(page, "GIF").waitFor({ state: "visible" });
  if (shots) await page.screenshot({ path: join(out, "cut-1-stickers.png"), clip: { x: 30, y: 30, width: 880, height: 500 } });

  // 2. Keep keeps the frame: a made still that remembers the video, its second, title and channel.
  await sticker(page, "Keep").click();
  await page.waitForFunction(() => /kept|library/i.test(document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent ?? ""), undefined, { timeout: 15_000 });
  let kept = await library(worker);
  assert.equal(kept.length, 1, "one frame kept");
  assert.deepEqual(kept[0], { site: "youtube", permalink: `https://www.youtube.com/watch?v=${ID}&t=8s`, author: "Blender", title: "Big Buck Bunny 60fps", mime: "image/jpeg", format: "image" });

  // 3. GIF opens the strip on the last five seconds; Esc leaves the video where it was.
  await page.locator("#movie_player").hover();
  await sticker(page, "GIF").click();
  await page.waitForFunction(() => !!document.querySelector("gonnakeepthis-cut")?.shadowRoot?.querySelector(".strip"));
  assert.equal(await inStrip(page, ".facts"), "0:03 – 0:08 · 5.0 s");
  assert.equal(await inStrip(page, "button.p"), "Cut 5 s");
  if (shots) await page.screenshot({ path: join(out, "cut-2-strip.png"), clip: { x: 30, y: 30, width: 880, height: 500 } });
  // Shorter with the arrow (the end moves back half a second), then put away.
  await page.keyboard.press("ArrowLeft");
  assert.equal(await inStrip(page, ".facts"), "0:03 – 0:07 · 4.5 s");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("gonnakeepthis-cut").count(), 0, "Esc closes the strip");
  assert.ok(Math.abs((await videoTime(page)) - 8) < 0.2, `back at 8 s, not ${await videoTime(page)}`);

  // 4. Enter replays the bit while recording it, then the maker opens on it next to the page.
  await page.locator("#movie_player").hover();
  await sticker(page, "GIF").click();
  await page.waitForFunction(() => !!document.querySelector("gonnakeepthis-cut")?.shadowRoot?.querySelector(".strip"));
  const opened = context.waitForEvent("page", { timeout: 30_000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => /of 5\.0 s/.test(document.querySelector("gonnakeepthis-cut")?.shadowRoot?.querySelector(".facts")?.textContent ?? ""), undefined, { timeout: 5000 });
  if (shots) await page.screenshot({ path: join(out, "cut-3-taking.png"), clip: { x: 30, y: 30, width: 880, height: 500 } });
  const maker = await opened;
  assert.match(maker.url(), /maker\.html\?clip=/);
  await maker.waitForFunction(() => /Big Buck Bunny 60fps · Make/.test(document.title), undefined, { timeout: 30_000 });
  assert.ok(Math.abs((await videoTime(page)) - 8) < 0.3, "the page's video is back where it was");
  // The whole bit is the cut: about five seconds.
  const est = await maker.locator(".est").innerText();
  // The recorded bit has a picture: the preview is not black once the maker has read it.
  await maker.waitForFunction(() => !/Working it out/.test(document.body.innerText), undefined, { timeout: 60_000 });
  await maker.waitForTimeout(500);
  const luma = await maker.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("canvas");
    if (!c) return -1;
    const copy = document.createElement("canvas");
    copy.width = 32;
    copy.height = 18;
    const g = copy.getContext("2d")!;
    g.drawImage(c, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i]! + d[i + 1]! + d[i + 2]!;
    return Math.round(sum / (32 * 18 * 3));
  });
  assert.ok(luma > 20, `the maker shows the recorded picture, not black (average ${luma})`);
  if (shots) await maker.screenshot({ path: join(out, "cut-4-maker.png") });

  // 5. Keep in the maker: a GIF from the same video, at the second the bit starts.
  await maker.getByRole("button", { name: /^Keep/ }).click();
  await maker.locator(".kept-banner").waitFor({ timeout: 60_000 });
  kept = await library(worker);
  assert.equal(kept.length, 2, "frame and GIF");
  const gif = kept.find((k) => k.format === "gif");
  assert.ok(gif, `a GIF kept: ${JSON.stringify(kept)}`);
  assert.equal(gif.permalink, `https://www.youtube.com/watch?v=${ID}&t=3s`);
  assert.equal(gif.site, "youtube");
  console.log(`✓ cut: frame kept, strip marks and closes, bit recorded and kept (${est})`);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
