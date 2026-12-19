/**
 * Keeping a whole Reddit video from the page, in headless Chromium: the post
 * video and a comment video (both stream in pieces, as on Reddit) offer Keep
 * beside ✂ GIF; Keep finds one file for each (the comment's picture and
 * sound come as two files, joined into one), and the kept state, the unkeep x
 * and Undo work as for pictures. No network: every request is answered locally.
 *
 *   pnpm build && pnpm e2e video        (SHOTS=1 for Day and Night screenshots)
 */
import { chromium, type Page, type Worker } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/comments-image-iaf.html"), "utf8");
const withSound = readFileSync(join(import.meta.dirname, "fixtures/clip-sound.mp4"));
const streamPicture = readFileSync(join(import.meta.dirname, "fixtures/stream-picture.mp4"));
const streamSound = readFileSync(join(import.meta.dirname, "fixtures/stream-sound.mp4"));
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
const shots = !!process.env.SHOTS;
mkdirSync(out, { recursive: true });

const THREAD = "https://www.reddit.com/r/interestingasfuck/comments/1y6e209/kids_today_will_never_understand_how_iconic_this/";
const POST_VIDEO = "https://v.redd.it/xgyd72nue14i1";
const COMMENT_VIDEO = "https://v.redd.it/dcy63cvw624i1";
const image = gradientPng(320, 240);
declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

const save = (p: Page) => p.locator("gonnakeepthis-save button.keep");
const gif = (p: Page) => p.locator("gonnakeepthis-gif button");
const label = (p: Page, text: string) =>
  p.waitForFunction((t) => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === t, text, { timeout: 15_000 });
/** The sticker went away (it lingers 1.5 s after a keep; longer on a busy machine). */
const goneAway = (p: Page) =>
  p.waitForFunction(() => (document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector(".wrap") as HTMLElement | null)?.style.display !== "block", undefined, { timeout: 15_000 });
const toastTitle = (p: Page) => p.evaluate(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent ?? "");

/** Reddit's players keep their <video> in a shadow root; the recorded page has none, so each gets one. */
async function dressPlayers(p: Page) {
  await p.evaluate(() => {
    for (const player of document.querySelectorAll<HTMLElement>("shreddit-player")) {
      player.style.cssText = "display:block;width:560px;height:360px;background:#000;margin:8px 0";
      if (player.shadowRoot) continue;
      const video = document.createElement("video");
      video.src = "https://www.reddit.com/e2e-clip.mp4";
      video.muted = true;
      video.style.cssText = "width:100%;height:100%;object-fit:contain";
      player.attachShadow({ mode: "open" }).append(video);
    }
  });
}

const library = async (worker: Worker) =>
  worker.evaluate(async () => {
    const db: IDBDatabase = await new Promise((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const captures = await new Promise<Array<{ source: { originalMediaUrl: string }; media: { mimeType: string; stored: string } }>>((ok, fail) => {
      if (!db.objectStoreNames.contains("captures")) return ok([]);
      const req = db.transaction("captures").objectStore("captures").getAll();
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    db.close();
    return captures.map((c) => ({ url: c.source.originalMediaUrl, mime: c.media.mimeType, stored: c.media.stored }));
  });

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

  const fetched: string[] = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>t</title></head><body>${fixture}</body></html>` });
    if (url === "https://www.reddit.com/e2e-clip.mp4") return route.fulfill({ contentType: "video/mp4", body: withSound });
    if (route.request().serviceWorker()) fetched.push(url);
    // The post video: the page offers Reddit's packaged MP4s, which carry the sound.
    if (url.startsWith("https://packaged-media.redd.it/xgyd72nue14i1/")) return route.fulfill({ contentType: "video/mp4", body: withSound });
    // The comment video offers none: its stream names a picture file and a sound file, which are joined.
    const asset = "https://v.redd.it/link/1y6e209/asset/dcy63cvw624i1/";
    if (url.startsWith(`${asset}HLSPlaylist.m3u8`))
      return route.fulfill({ contentType: "application/vnd.apple.mpegurl", body: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="6",NAME="128",URI="HLS_AUDIO_128.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=240x320,AUDIO="6"\nHLS_320.m3u8\n' });
    if (url === `${asset}HLS_320.m3u8`) return route.fulfill({ contentType: "application/vnd.apple.mpegurl", body: '#EXTM3U\n#EXT-X-MAP:URI="CMAF_320.mp4"\n#EXTINF:3,\nCMAF_320.mp4\n' });
    if (url === `${asset}HLS_AUDIO_128.m3u8`) return route.fulfill({ contentType: "application/vnd.apple.mpegurl", body: '#EXTM3U\n#EXT-X-MAP:URI="CMAF_AUDIO_128.mp4"\n#EXTINF:3,\nCMAF_AUDIO_128.mp4\n' });
    if (url === `${asset}CMAF_320.mp4`) return route.fulfill({ contentType: "video/mp4", body: streamPicture });
    if (url === `${asset}CMAF_AUDIO_128.mp4`) return route.fulfill({ contentType: "video/mp4", body: streamSound });
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) return route.fulfill({ contentType: "image/png", body: image });
    // Logged out: the thread JSON is refused, as on Reddit.
    return route.fulfill({ status: 403, contentType: "text/html", body: "<html>blocked</html>" });
  });

  const page = await context.newPage();
  await page.goto(THREAD);
  await dressPlayers(page);
  const postPlayer = page.locator('shreddit-player[post-type="video"]');
  const commentPlayer = page.locator('shreddit-comment[thingid="t1_19t8u7n7ccjfl"] shreddit-player');

  // 1. The post video offers Keep beside ✂ GIF, and says it keeps the whole video.
  await postPlayer.hover();
  await save(page).waitFor({ state: "visible" });
  await gif(page).waitFor({ state: "visible" });
  assert.equal(await save(page).textContent(), "Keep");
  assert.equal(await save(page).getAttribute("title"), "Keep the whole video");
  if (shots) await postPlayer.screenshot({ path: join(out, "video-hover-day.png") });

  // 2. Keep: one packaged file comes, with its sound, so nothing about sound is said.
  await save(page).click();
  await label(page, KEPT);
  let kept = await library(worker);
  assert.equal(kept.length, 1);
  assert.deepEqual(kept[0], { url: POST_VIDEO, mime: "video/mp4", stored: "file" });
  assert.ok(fetched.some((u) => u.startsWith("https://packaged-media.redd.it/xgyd72nue14i1/pb/m2-res_")), `fetched: ${fetched.join(", ")}`);
  assert.ok(!(await toastTitle(page)).includes("without sound"), "a video with its sound says nothing about sound");
  if (shots) await postPlayer.screenshot({ path: join(out, "video-kept-day.png") });

  // 3. The unkeep x takes it out, Undo puts it back, as for pictures.
  await page.mouse.move(0, 0);
  await goneAway(page);
  await postPlayer.hover();
  await label(page, "Kept");
  await page.locator("gonnakeepthis-save .wrap").hover();
  await page.locator("gonnakeepthis-save button.unkeep").click();
  await label(page, "Keep");
  // The Unkept notice arrives while the first keep's notice may be leaving: it stays.
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".act")?.textContent === "Undo", undefined, { timeout: 5000 });
  assert.equal((await library(worker)).length, 0, "unkept");
  await page.locator("gonnakeepthis-toast .act").click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent === "Back in your library");
  assert.equal((await library(worker)).length, 1, "back after Undo");

  // 4. After a reload it shows Kept at once.
  await page.reload();
  await dressPlayers(page);
  await postPlayer.hover();
  await label(page, "Kept");

  // 5. A comment's video is its own video, not the post's: its picture and sound come as two files, kept as one.
  await page.mouse.move(0, 0);
  await goneAway(page);
  await commentPlayer.scrollIntoViewIfNeeded();
  await commentPlayer.hover();
  await label(page, "Keep");
  await save(page).click();
  await label(page, KEPT);
  await page.waitForTimeout(600);
  assert.ok(!(await toastTitle(page)).includes("without sound"), "the joined video has its sound");
  // The kept file plays in the browser, picture and sound together.
  const extensionId = new URL(worker.url()).host;
  const player = await context.newPage();
  await player.goto(`chrome-extension://${extensionId}/library.html`);
  const played = await player.evaluate(async (address) => {
    const db: IDBDatabase = await new Promise((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const all = <T,>(store: string) =>
      new Promise<T[]>((ok, fail) => {
        const req = db.transaction(store).objectStore(store).getAll();
        req.onsuccess = () => ok(req.result as T[]);
        req.onerror = () => fail(req.error);
      });
    const captures = await all<{ contentHash: string; source: { originalMediaUrl: string } }>("captures");
    const hash = captures.find((c) => c.source.originalMediaUrl === address)!.contentHash;
    const rows = await all<{ contentHash?: string; hash?: string; file?: Blob; bytes?: ArrayBuffer; type?: string }>("files");
    db.close();
    const row = rows.find((r) => r.contentHash === hash || r.hash === hash) ?? rows.find((r) => (r.file?.size ?? r.bytes?.byteLength ?? 0) > 20000);
    const blob = row?.file ?? new Blob([row!.bytes!], { type: row?.type ?? "video/mp4" });
    const video = document.createElement("video");
    video.muted = true;
    video.src = URL.createObjectURL(blob);
    document.body.append(video);
    await video.play();
    await new Promise((done) => (video.onended = done));
    const v = video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number; webkitVideoDecodedByteCount?: number };
    return { audio: v.webkitAudioDecodedByteCount ?? 0, picture: v.webkitVideoDecodedByteCount ?? 0, duration: video.duration };
  }, COMMENT_VIDEO);
  await player.close();

  // 5b. Opened on purpose (the big view), it plays with its sound and its controls; muting it is remembered.
  const big = await context.newPage();
  await big.goto(`chrome-extension://${extensionId}/library.html`);
  const commentId = await big.evaluate(async (address) => {
    const db: IDBDatabase = await new Promise((ok) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
    });
    const rows = await new Promise<Array<{ id: string; source: { originalMediaUrl: string } }>>((ok) => {
      const req = db.transaction("captures").objectStore("captures").getAll();
      req.onsuccess = () => ok(req.result);
    });
    db.close();
    return rows.find((r) => r.source.originalMediaUrl === address)!.id;
  }, COMMENT_VIDEO);
  const openBig = async () => {
    await big.goto(`chrome-extension://${extensionId}/library.html?item=${encodeURIComponent(commentId)}`);
    const v = big.locator(".detail video, [role=dialog] video").first();
    await v.waitFor();
    await big.waitForFunction(() => {
      const el = document.querySelector<HTMLVideoElement>(".detail video, [role=dialog] video");
      return !!el && !el.paused;
    });
    return v;
  };
  let bigVideo = await openBig();
  const state = () => bigVideo.evaluate((el: HTMLVideoElement) => ({ muted: el.muted, controls: el.controls }));
  assert.deepEqual(await state(), { muted: false, controls: true }, "the big view plays with its sound");
  // The thread beside it names where it was found, without showing the same video again.
  assert.equal(await big.locator(".origin video, .origin img").count(), 0, "no second copy under Where you found it");
  if (shots) await big.screenshot({ path: join(out, "video-big-day.png") });
  await bigVideo.evaluate((el: HTMLVideoElement) => (el.muted = true));
  await big.waitForTimeout(300);
  bigVideo = await openBig();
  assert.equal((await state()).muted, true, "a muted choice is remembered");
  await bigVideo.evaluate((el: HTMLVideoElement) => (el.muted = false));
  await big.waitForTimeout(300);
  await big.close();
  assert.ok(played.audio > 0 && played.picture > 0, `the joined video plays both: ${JSON.stringify(played)}`);
  kept = await library(worker);
  assert.deepEqual(kept.map((k) => k.url).sort(), [COMMENT_VIDEO, POST_VIDEO].sort());
  // Pointing at Keep leaves ✂ GIF where it is.
  await gif(page).waitFor({ state: "visible" });
  if (shots) {
    await page.waitForTimeout(700);
    const box = (await commentPlayer.boundingBox())!;
    await page.screenshot({ path: join(out, "video-comment-day.png"), clip: { x: 0, y: Math.max(0, box.y - 40), width: 1280, height: 900 - Math.max(0, box.y - 40) } });
  }

  // 6. Night: the same stickers in the night look.
  if (shots) {
    await worker.evaluate(() => chrome.storage.local.set({ look: "night" }));
    await page.reload();
    await dressPlayers(page);
    await page.evaluate(() => scrollTo(0, 0));
    await postPlayer.hover();
    await label(page, "Kept");
    await page.waitForTimeout(400);
    await postPlayer.screenshot({ path: join(out, "video-kept-night.png") });
    await page.mouse.move(0, 0);
    await goneAway(page);
    await page.locator("shreddit-post").first().evaluate((el) => el.scrollIntoView());
    await page.locator('shreddit-comment[thingid="t1_19t8u7n7ccjfl"]').evaluate((el) => {
      // A fresh comment video, not kept yet.
      const p = el.querySelector("shreddit-player")!;
      p.setAttribute("src", "https://v.redd.it/link/1y6e209/asset/fresh1/HLSPlaylist.m3u8");
      p.setAttribute("caption-url", "https://v.redd.it/fresh1/wh_ben_en.vtt");
    });
    await commentPlayer.scrollIntoViewIfNeeded();
    await commentPlayer.hover();
    await label(page, "Keep");
    await commentPlayer.screenshot({ path: join(out, "video-hover-night.png") });
  }
  console.log("video e2e passed", shots ? `; screenshots in ${out}` : "");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
