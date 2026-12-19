/**
 * The thread map in headless Chromium: nothing on a thread until it is
 * switched on, then a rail with one tick per reaction, a card for the tick
 * pointed at, Alt+Down / Alt+Up stepping through the reactions, the popup's
 * count, and the rail's own way out with Undo.
 *
 *   pnpm build && pnpm e2e thread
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
const LISTING = "https://www.reddit.com/r/pics/";
const KEY = "gonnakeepthis:thread-map";
const image = gradientPng(320, 240);
// The recorded comments, with reading between them as a real thread has, so there is somewhere to scroll.
const filler = `<div style="height:1400px;font:16px sans-serif;padding:24px">${"<p>Words between the reactions.</p>".repeat(12)}</div>`;
const page_ = (body: string) => `<!doctype html><html><head><title>t</title><style>shreddit-player{display:block;width:320px;height:180px;background:#456}</style></head><body style="margin:0">${body}</body></html>`;
const tall = fixture.replace(/<shreddit-comment /g, (m, at: number) => (at > 2000 ? filler + m : m)) + filler;

declare const chrome: {
  tabs: { query(q: object): Promise<Array<{ id?: number; url?: string }>>; sendMessage(id: number, m: object): Promise<unknown> };
  storage: { local: { set(items: object): Promise<void>; get(key: string): Promise<Record<string, unknown>> } };
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

const rail = (page: Page) => page.locator("gonnakeepthis-map .rail");
const ticks = (page: Page) => page.locator("gonnakeepthis-map .tick");
const toastTitle = (page: Page) =>
  page.evaluate(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent ?? "");
/** How far the n-th reaction's middle sits from the middle of the screen. */
const offCentre = async (page: Page, author: string) => {
  // Let a smooth scroll come to rest first.
  await page.waitForFunction(() => {
    const w = window as unknown as { __y?: number; __n?: number };
    w.__n = w.__y === scrollY ? (w.__n ?? 0) + 1 : 0;
    w.__y = scrollY;
    return w.__n >= 5;
  }, undefined, { polling: 60 });
  return page.evaluate((a) => {
    const owner = document.querySelector(`shreddit-comment[author="${a}"]`)!;
    const media = [...owner.querySelectorAll("shreddit-player, figure img")].find((m) => m.closest("shreddit-comment") === owner)!;
    const r = media.getBoundingClientRect();
    return Math.round(r.top + r.height / 2 - innerHeight / 2);
  }, author);
};

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) return route.fulfill({ contentType: "text/html", body: page_(tall) });
    if (url === LISTING) return route.fulfill({ contentType: "text/html", body: page_("<main>posts</main>") });
    if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) return route.fulfill({ contentType: "image/png", body: image });
    return route.fulfill({ status: 404, body: "" });
  });
  const status = () =>
    worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      return (await chrome.tabs.sendMessage(tab!.id!, { type: "gonnakeepthis/thread-map" })) as { thread: boolean; shown: boolean; reactions: number; closed: number };
    }, THREAD);

  const page = await context.newPage();
  await page.goto(THREAD);
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save") !== null);

  // 1. Off until asked for: the page carries no rail, yet the popup's question is answered.
  assert.equal(await page.evaluate(() => document.querySelector("gonnakeepthis-map")), null, "no rail before it is switched on");
  const before = await status();
  assert.deepEqual([before.thread, before.shown, before.reactions], [true, false, 3], "the popup learns the count without the rail");
  assert.ok(before.closed > 0, "closed branches are counted");

  // 2. Switched on: one tick per reaction, the count on top, narrower ticks for replies.
  await worker.evaluate((k) => chrome.storage.local.set({ [k]: { shown: true } }), KEY);
  await rail(page).waitFor({ state: "visible" });
  assert.equal(await ticks(page).count(), 3);
  assert.equal(await page.locator("gonnakeepthis-map .count").textContent(), "3");
  const widths = await ticks(page).evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetWidth));
  assert.ok(widths[1]! < widths[0]!, `a reply's tick is narrower (${widths.join(",")})`);
  const tops = await ticks(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  assert.ok(tops[0]! < tops[1]! && tops[1]! < tops[2]!, "ticks follow the page's order");

  // 3. Pointing at a tick shows what it answered.
  await ticks(page).nth(1).hover();
  const card = page.locator("gonnakeepthis-map .card");
  await card.waitFor({ state: "visible" });
  assert.match((await card.locator(".facts").textContent()) ?? "", /^Picture · user3 · \d+$/);
  assert.ok(((await card.locator(".setup").textContent()) ?? "").startsWith("user2: "), "the card leads with who it answered");
  await page.screenshot({ path: join(out, "thread-map-card.png") });
  await page.mouse.move(400, 400);
  await card.waitFor({ state: "hidden" });

  // 4. Alt+Down walks the reactions, Alt+Up walks back; the end says so.
  await page.keyboard.press("Alt+ArrowDown");
  assert.ok(Math.abs(await offCentre(page, "user2")) < 40, "the first reaction is in the middle of the screen");
  assert.ok(await ticks(page).nth(0).evaluate((e) => e.hasAttribute("data-here")), "its tick is marked");
  await page.screenshot({ path: join(out, "thread-map-step.png") });
  await page.keyboard.press("Alt+ArrowDown");
  assert.ok(Math.abs(await offCentre(page, "user3")) < 40, "then the reply to it");
  await page.keyboard.press("Alt+ArrowDown");
  assert.ok(Math.abs(await offCentre(page, "user4")) < 40, "then the third");
  await page.keyboard.press("Alt+ArrowDown");
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-toast") !== null);
  assert.equal(await toastTitle(page), "That was the last reaction so far");
  await page.keyboard.press("Alt+ArrowUp");
  assert.ok(Math.abs(await offCentre(page, "user3")) < 40, "Alt+Up goes back one");

  // 4b. A GIF's card plays the small clip its player plays: Reddit's GIF players carry no still.
  await ticks(page).nth(0).hover();
  await card.waitFor({ state: "visible" });
  assert.match((await card.locator("video").getAttribute("src")) ?? "", /^https:\/\/external-preview\.redd\.it\//, "the card plays the GIF's clip");
  assert.equal(await card.locator("video").isVisible(), true);
  assert.equal(await card.locator("img").isVisible(), false);
  await page.mouse.move(400, 400);

  // 4c. A folded branch keeps its tick, drawn hollow; steps pass over it, and its tick says where it is.
  await page.evaluate(() => {
    const reply = document.querySelector<HTMLElement>('shreddit-comment[author="user3"]')!;
    reply.style.display = "none";
    document.body.click();
  });
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-map")!.shadowRoot!.querySelectorAll(".tick")[1]!.hasAttribute("data-folded"));
  await ticks(page).nth(0).click();
  await page.keyboard.press("Alt+ArrowDown");
  assert.ok(Math.abs(await offCentre(page, "user4")) < 40, "a step passes over the folded reaction");
  await ticks(page).nth(1).click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".title")?.textContent === "It is inside a folded branch");
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('shreddit-comment[author="user3"]')!.style.display = "";
    document.body.click();
  });
  await page.waitForFunction(() => !document.querySelector("gonnakeepthis-map")!.shadowRoot!.querySelectorAll(".tick")[1]!.hasAttribute("data-folded"));

  // 5. A click on a tick goes there too.
  await ticks(page).nth(0).click();
  assert.ok(Math.abs(await offCentre(page, "user2")) < 40);

  // 6. A branch the reader opens joins the map by itself.
  await page.evaluate(() => {
    const first = document.querySelector('shreddit-comment[author="user4"]')!;
    const more = first.cloneNode(true) as Element;
    more.setAttribute("thingid", "t1_opened");
    more.setAttribute("author", "user9");
    first.after(more);
  });
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-map")!.shadowRoot!.querySelectorAll(".tick").length === 4);
  assert.equal(await page.locator("gonnakeepthis-map .count").textContent(), "4");

  // 7. The keys stay out of the way while typing.
  await page.evaluate(() => {
    const box = document.createElement("textarea");
    box.id = "typing";
    box.style.cssText = "position:fixed;top:80px;left:20px";
    document.body.append(box);
    box.focus();
  });
  const y = await page.evaluate(() => scrollY);
  await page.keyboard.press("Alt+ArrowDown");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => scrollY), y, "no stepping from inside a text box");
  await page.evaluate(() => document.getElementById("typing")!.remove());

  // 8. Night look, for the record.
  await worker.evaluate(() => chrome.storage.local.set({ look: "night" }));
  await page.waitForTimeout(300);
  await ticks(page).nth(1).hover();
  await card.waitFor({ state: "visible" });
  await page.screenshot({ path: join(out, "thread-map-night.png") });
  await page.mouse.move(400, 400);
  await worker.evaluate(() => chrome.storage.local.set({ look: "day" }));

  // 9. Not a thread: no rail, though the switch stays on.
  const listing = await context.newPage();
  await listing.goto(LISTING);
  await listing.waitForTimeout(600);
  assert.equal(await listing.locator("gonnakeepthis-map .rail:not([hidden])").count(), 0, "no rail on a listing");
  await listing.close();

  // 10. The rail's own x hides it everywhere, with Undo.
  await page.bringToFront();
  await page.locator('gonnakeepthis-map button[aria-label="Hide the thread map"]').click();
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-map") === null);
  assert.equal(await toastTitle(page), "Thread map hidden");
  assert.equal((await status()).shown, false);
  await page.locator("gonnakeepthis-toast .act").click();
  await rail(page).waitFor({ state: "visible" });
  assert.equal((await status()).shown, true);

  console.log("thread: ok");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
