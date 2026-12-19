/**
 * End-to-end check of an opt-in site in headless Chromium: turning Bluesky
 * on registers its content script at runtime, Keep on a recorded thread
 * page saves the full-size image with the thread context from the (stubbed)
 * public API, and turning it off unregisters the script. No network.
 *
 * Chromium's permission prompt cannot be clicked headless, so the test runs
 * a copy of the build whose manifest grants the site's origins up front, as
 * if the user had said yes.
 *
 *   pnpm build && pnpm e2e:bluesky
 */
import { chromium, type Worker } from "playwright";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng, readBack } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const recorded = join(root, "packages/adapter-bluesky/fixtures/recorded");
const fixture = readFileSync(join(recorded, "thread.html"), "utf8");
const threadJson = readFileSync(join(recorded, "thread-root.json"), "utf8");

const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
// The real build must not require the site: it is opt-in (see wxt.config.ts).
assert.ok(
  !JSON.stringify([manifest.host_permissions, manifest.permissions]).includes("bsky.app"),
  "bsky.app must stay an optional permission in the build",
);
manifest.host_permissions.push("https://bsky.app/*", "https://*.bsky.app/*");
writeFileSync(manifestPath, JSON.stringify(manifest));

// The extension APIs, as far as these checks use them inside the worker.
declare const chrome: {
  scripting: { getRegisteredContentScripts(): Promise<Array<{ id: string }>> };
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
};

const PAGE = "https://bsky.app/profile/bsky.app/post/3mxu3hsnebc2v";
const CID = "bafkreidvywlo2nyrizqs7vy7rl7e4m5hedt75lxq2xcpb4rlljvtyqhck4";
const ORIGINAL = `https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:z72i7hdynmk6r22z27h6tvur/${CID}@jpeg`;
const image = gradientPng(320, 240);
// The recording has no stylesheet, so its boxes overlap; the image under test is lifted on top.
const ISOLATE = `img[src*="${CID}"] { position: fixed !important; top: 40px; left: 40px; width: 320px; height: 240px; z-index: 9999; }`;

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

  const apiCalls: string[] = [];
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url.startsWith(PAGE)) {
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>t</title><style>${ISOLATE}</style></head><body>${fixture}</body></html>` });
    }
    if (url.startsWith("https://public.api.bsky.app/")) {
      apiCalls.push(url);
      return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: threadJson });
    }
    if (/^https:\/\/(cdn|k\.gifs)\.bsky\.app\//.test(url)) return route.fulfill({ contentType: "image/png", body: image });
    return route.fulfill({ status: 404, body: "" });
  });

  const registered = () =>
    worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));

  // 1. Off by default: nothing registered, no button on the page.
  assert.deepEqual(await registered(), []);

  // 2. Turned on: the worker registers the script.
  await worker.evaluate(() => chrome.storage.local.set({ "gonnakeepthis:sites": ["bluesky"] }));
  for (let i = 0; i < 50 && !(await registered()).includes("site-bluesky"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await registered(), ["site-bluesky"]);

  // 3. Keep the focused post's image.
  const page = await context.newPage();
  await page.goto(PAGE);
  await page.locator(`[data-testid="postThreadItem-by-bsky.app"] img[src*="${CID}"]`).first().hover();
  const keep = page.locator("gonnakeepthis-save button.keep");
  await keep.waitFor({ state: "visible" });
  await keep.click();
  await page.waitForFunction(() => {
    const b = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep");
    return b && b.textContent !== "Keeping…" && b.textContent !== "Keep";
  });
  assert.equal(await keep.textContent(), KEPT, `save failed: ${await keep.getAttribute("title")}`);
  assert.equal(apiCalls.length, 1, "one thread API call");

  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  const stored = await library.waitForFunction(readBack, undefined, { timeout: 15_000, polling: 250 }).then((h) => h.jsonValue());
  if (!stored) throw new Error("nothing stored");
  assert.equal(stored.capture.source.site, "bluesky");
  assert.equal(stored.capture.source.permalink, PAGE);
  assert.equal(stored.capture.source.originalMediaUrl, ORIGINAL);
  assert.equal(stored.capture.source.author, "bsky.app");
  assert.equal(stored.capture.context.caption, "saw some cool clouds today");
  assert.match(stored.capture.context.mediaText ?? "", /cloud inversion/);
  assert.equal(stored.capture.context.score, 7679);
  assert.ok(stored.capture.context.replies.length > 0);

  // 4. Turned off: unregistered.
  await worker.evaluate(() => chrome.storage.local.set({ "gonnakeepthis:sites": [] }));
  for (let i = 0; i < 50 && (await registered()).length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await registered(), []);
  console.log("bluesky e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
