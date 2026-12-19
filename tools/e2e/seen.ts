/**
 * Seen lately in headless Chromium: nothing is remembered until the switch is
 * on; then the reactions that stayed on screen in a thread wait under the
 * library, where one is kept, one is refused (with Undo) and Look elsewhere
 * opens; turning the switch off forgets them.
 *
 *   pnpm build && pnpm e2e seen
 */
import { chromium, type Page, type Worker } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/comments-giphy-pics.html"), "utf8");
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const THREAD = "https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/";
const KEY = "gonnakeepthis:seen";
const POOL = "gonnakeepthis:seen-pool";
const image = gradientPng(320, 240);
const clip = readFileSync(join(import.meta.dirname, "fixtures/player.webm"));
const cors = { "access-control-allow-origin": "*" };
const filler = `<div style="height:900px;font:16px sans-serif;padding:24px">${"<p>Words between the reactions.</p>".repeat(8)}</div>`;
const html = `<!doctype html><html><head><title>t</title><style>shreddit-player{display:block;width:320px;height:180px;background:#456}</style></head><body style="margin:0">${
  fixture.replace(/<shreddit-comment /g, (m, at: number) => (at > 2000 ? filler + m : m)) + filler
}</body></html>`;

declare const chrome: { storage: { local: { set(items: object): Promise<void>; get(key: string): Promise<Record<string, unknown>> } } };

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) return route.fulfill({ contentType: "text/html", body: html });
    if (/^https:\/\/external-preview\.redd\.it\/.*format=mp4/.test(url)) return route.fulfill({ contentType: "video/webm", headers: cors, body: clip });
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) return route.fulfill({ contentType: "image/png", headers: cors, body: image });
    return route.fulfill({ status: 404, body: "" });
  });
  const pool = () => worker.evaluate(async (k) => ((await chrome.storage.local.get(k))[k] as { items: Array<{ key: string; signals: { onScreenMs: number } }> } | undefined)?.items ?? [], POOL);
  /** Reads the thread as someone would: each reaction in the middle of the screen for a moment. */
  const read = async (page: Page) => {
    for (const author of ["user2", "user3", "user4"]) {
      await page.evaluate((a) => {
        const owner = document.querySelector(`shreddit-comment[author="${a}"]`)!;
        [...owner.querySelectorAll("shreddit-player, figure img")].find((m) => m.closest("shreddit-comment") === owner)!.scrollIntoView({ block: "center" });
      }, author);
      await page.waitForTimeout(1400);
    }
    // Leaving the page is when it reports.
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await page.waitForTimeout(500);
  };

  const page = await context.newPage();
  await page.goto(THREAD);
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);

  // 1. Off until asked for: a thread read from top to bottom leaves nothing behind.
  await read(page);
  assert.equal((await pool()).length, 0, "nothing is remembered while the switch is off");

  // 2. On: what stayed on screen is remembered, with how long.
  await worker.evaluate((k) => chrome.storage.local.set({ [k]: { on: true } }), KEY);
  await page.waitForTimeout(300);
  await read(page);
  const seen = await pool();
  assert.equal(seen.length, 3, `three reactions were on screen (${seen.map((i) => i.key).join(", ")})`);
  assert.ok(seen.every((i) => i.signals.onScreenMs >= 1000), "each for more than a second");

  // 3. They wait under the library, each with the reason it is there.
  const library = await context.newPage();
  const base = worker.url().replace(/\/[^/]*$/, "");
  await library.goto(`${base}/library.html`);
  const section = library.getByTestId("seen-lately");
  await section.waitFor({ state: "visible" });
  const tiles = section.locator("li[data-key]");
  await assert.doesNotReject(tiles.nth(2).waitFor({ state: "visible" }));
  assert.equal(await tiles.count(), 3);
  assert.ok(((await tiles.first().locator(".why").textContent()) ?? "").length > 3, "a tile says why it is here");
  await library.screenshot({ path: join(out, "seen-lately.png"), fullPage: true });

  // 4. The pane says what it answered; K keeps it and it leaves the section.
  const picture = section.locator('li[data-key*="nupq1xny214i1"]');
  await picture.locator(".card-open").focus();
  await section.locator(".seen-pane").waitFor({ state: "visible" });
  await library.screenshot({ path: join(out, "seen-pane.png"), fullPage: true });
  const first = await picture.getAttribute("data-key");
  await library.keyboard.press("k");
  await library.waitForFunction((k) => !document.querySelector(`[data-testid="seen-lately"] li[data-key="${CSS.escape(k!)}"]`), first);
  await library.locator(".browse > .grid .card").first().waitFor({ state: "visible" });
  await library.waitForFunction(() => document.querySelectorAll('[data-testid="seen-lately"] li[data-key]').length === 2);
  assert.equal((await pool()).length, 2, "the kept one left the pool");

  // 5. Backspace is "not for me", and Undo brings it back.
  await tiles.first().locator(".card-open").focus();
  await library.keyboard.press("Backspace");
  await library.waitForFunction(() => document.querySelectorAll('[data-testid="seen-lately"] li[data-key]').length === 1);
  await library.waitForTimeout(300);
  assert.equal((await pool()).length, 1);
  await library.getByRole("button", { name: "Undo" }).click();
  await library.waitForFunction(() => document.querySelectorAll('[data-testid="seen-lately"] li[data-key]').length === 2);
  await library.waitForTimeout(300);
  assert.equal((await pool()).length, 2, "Undo puts it back");

  // 6. E opens Look elsewhere with places to search, none of them asked from here.
  await tiles.first().locator(".card-open").focus();
  await library.keyboard.press("e");
  const sheet = library.getByTestId("look-elsewhere");
  await sheet.waitFor({ state: "visible" });
  await sheet.getByLabel("Words to look for").fill("surprised pikachu");
  assert.ok((await sheet.locator(".acts .act").count()) >= 4, "places to look");
  await library.screenshot({ path: join(out, "look-elsewhere.png") });
  await library.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });

  // 7. Searching the library reaches them too; words that fit nothing hide the section.
  await library.keyboard.press("/");
  await library.keyboard.type("zzzzqqqq");
  await section.waitFor({ state: "hidden" });

  // 8. Turning the switch off in Keeping forgets them.
  const settings = await context.newPage();
  await settings.goto(`${base}/options.html#keeping`);
  const toggle = settings.getByTestId("seen-switch");
  await toggle.waitFor({ state: "visible" });
  assert.match((await settings.getByTestId("seen-line").textContent()) ?? "", /^2 remembered\./);
  await settings.screenshot({ path: join(out, "seen-switch.png") });
  await toggle.click();
  await settings.waitForTimeout(400);
  assert.equal((await pool()).length, 0, "off forgets what was remembered");
  console.log("seen: ok");
} catch (error) {
  failed = true;
  console.error(error);
  for (const [i, p] of context.pages().entries()) await p.screenshot({ path: join(out, `seen-failed-${i}.png`) }).catch(() => undefined);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
