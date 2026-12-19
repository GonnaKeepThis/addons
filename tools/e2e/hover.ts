/**
 * End-to-end check of animations on hover in the library, in headless
 * Chromium: cards show stills at rest; hovering or focusing an animated one
 * plays its original (a link-only item's is fetched from the source after a
 * short pause, never kept); leaving puts the still back; a source that is
 * gone leaves the still and marks the item; reduced motion keeps stills.
 * No network.
 *
 *   pnpm build && pnpm e2e:hover
 */
import { chromium, type Page } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const extensionDir = builtExtension("chrome");
const original = gradientPng(64, 48);

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

const fetched: string[] = [];
let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    fetched.push(url);
    if (url.endsWith("/live.gif")) return route.fulfill({ contentType: "image/gif", body: original });
    return route.fulfill({ status: 404, body: "" });
  });

  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  await library.waitForLoadState("networkidle");
  await library.evaluate(seed, [...original]);
  await library.reload();
  await library.locator(".grid .card img").first().waitFor();
  // The welcome tab opens on install and may come to the front; hover needs the library in front.
  await library.bringToFront();

  const src = (page: Page, id: string) =>
    page.locator(`.card:has(.card-open[aria-label="Open ${id}"]) .thumb img`).first().getAttribute("src");
  const card = (page: Page, id: string) => page.locator(`.card:has(.card-open[aria-label="Open ${id}"])`);

  // At rest: every card shows its still.
  const stills = Object.fromEntries(await Promise.all(["stored", "live", "gone"].map(async (id) => [id, await src(library, id)] as const)));
  assert.equal(new Set(Object.values(stills)).size, 3, "three distinct stills");

  // A stored GIF plays at once on hover, over its still (never in place of it,
  // so no moment without a picture), and the still alone comes back after.
  await card(library, "stored").hover();
  await library.waitForFunction(() => !!document.querySelector('.card-open[aria-label="Open stored"] .live-layer.on'), undefined);
  await library.mouse.move(5, 5);
  await library.waitForFunction(() => !document.querySelector('.card-open[aria-label="Open stored"] .live-layer'));

  // A link-only one waits, fetches the source, plays, and is not kept.
  await card(library, "live").hover();
  await library.waitForFunction(() => !!document.querySelector('.card-open[aria-label="Open live"] .live-layer.on'), undefined, { timeout: 5000 });
  assert.equal(fetched.filter((u) => u.endsWith("/live.gif")).length, 1);
  await library.mouse.move(5, 5);
  await card(library, "live").hover();
  await library.waitForTimeout(400);
  assert.equal(fetched.filter((u) => u.endsWith("/live.gif")).length, 1, "a second hover is served from memory");
  assert.equal(await library.evaluate(countFiles), 1, "hovering kept no file");

  // Keyboard focus plays too.
  await library.mouse.move(5, 5);
  await library.locator('.card-open[aria-label="Open stored"]').focus();
  await library.waitForFunction(() => !!document.querySelector('.card-open[aria-label="Open stored"] .live-layer.on'), undefined);
  await library.locator('.card-open[aria-label="Open stored"]').blur();

  // A gone source keeps the still, and the item is marked gone.
  await card(library, "gone").hover();
  await library.waitForTimeout(800);
  assert.equal(await src(library, "gone"), stills.gone);
  assert.equal(await card(library, "gone").locator(".live-layer").count(), 0);
  assert.ok(await library.evaluate(goneMarked), "the item is marked gone");

  // Reduced motion: stills only.
  const calm = await context.newPage();
  await calm.emulateMedia({ reducedMotion: "reduce" });
  await calm.goto(`chrome-extension://${extensionId}/library.html`);
  await calm.locator(".grid .card img").first().waitFor();
  const calmStill = await src(calm, "stored");
  await card(calm, "stored").hover();
  await calm.waitForTimeout(500);
  assert.equal(await src(calm, "stored"), calmStill, "reduced motion keeps the still");
  assert.equal(await card(calm, "stored").locator(".live-layer").count(), 0, "and plays nothing over it");
  console.log("hover e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: one stored GIF, one link-only, one link-only whose source is gone. */
async function seed(originalBytes: number[]): Promise<void> {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const paint = async (colour: string) => {
    const canvas = new OffscreenCanvas(120, 90);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 120, 90);
    return canvas.convertToBlob({ type: "image/png" });
  };
  const now = Date.now();
  const specs = [
    { id: "stored", colour: "#c0392b", file: await paint("#e74c3c") },
    { id: "live", colour: "#27ae60", file: new Blob([new Uint8Array(originalBytes)], { type: "image/gif" }), link: true },
    { id: "gone", colour: "#2980b9", file: await paint("#3498db"), link: true },
  ];
  for (const [i, s] of specs.entries()) {
    const file = new Blob([await s.file.arrayBuffer()], { type: "image/gif" });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 36e5).toISOString();
    const capture = {
      schemaVersion: 5,
      id: `e2e-${s.id}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: "image/gif", byteSize: file.size, width: 120, height: 90, animated: true, ...(s.link ? { stored: "link" } : {}) },
      source: {
        site: "reddit",
        permalink: `https://www.reddit.com/r/e2e/comments/${i}/${s.id}/`,
        originalMediaUrl: `https://i.redd.it/${s.id}.gif`,
        community: "e2e",
        nsfw: false,
      },
      // Present, so the background pass has nothing to fetch and only hovers reach the source.
      perceptualHash: "0123456789abcdef",
      context: { postTitle: s.id, replies: [] },
      user: { tags: [], favourite: false },
      usage: { count: 0 },
    };
    const thumb = await paint(s.colour);
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files", "thumbs"], "readwrite");
      tx.objectStore("captures").put(capture);
      if (!s.link) tx.objectStore("files").put({ contentHash, file });
      tx.objectStore("thumbs").put({ contentHash, thumb });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  }
  db.close();
}

async function countFiles(): Promise<number> {
  const db = await new Promise<IDBDatabase>((ok) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
  });
  const n = await new Promise<number>((ok) => {
    const req = db.transaction("files").objectStore("files").count();
    req.onsuccess = () => ok(req.result);
  });
  db.close();
  return n;
}

async function goneMarked(): Promise<boolean> {
  const db = await new Promise<IDBDatabase>((ok) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
  });
  const c = await new Promise<{ media: { sourceGoneAt?: string } } | undefined>((ok) => {
    const req = db.transaction("captures").objectStore("captures").get("e2e-gone");
    req.onsuccess = () => ok(req.result);
  });
  db.close();
  return !!c?.media.sourceGoneAt;
}
