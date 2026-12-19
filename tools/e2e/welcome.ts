/**
 * The first minute, end to end in headless Chromium: the welcome page keeps
 * its drawn picture for real, the picker opens in the page's reply box when
 * the worker passes the shortcut on (as it does for the add-on's own pages),
 * Enter sends the picture into the box, and the first steps tick. Then an
 * empty picker on a page offers its two ways in. No network: the page asks
 * no site for anything, and the pretend Reddit page is answered locally.
 *
 *   pnpm build && tsx tools/e2e/welcome.ts
 */
import { chromium, type Worker } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
  tabs: { query(q: object): Promise<Array<{ id?: number; url?: string }>> };
  runtime: { sendMessage(message: unknown): Promise<unknown> };
  scripting: { executeScript(o: object): Promise<unknown> };
};

const out = join(process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out"), "welcome");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
const PAGE = "https://www.reddit.com/r/test/comments/1/first/";

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  const asked: string[] = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    asked.push(url);
    if (url === PAGE) return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>t</title><textarea id="box"></textarea>` });
    return route.fulfill({ status: 404, body: "" });
  });

  // 1. An empty picker on a page: two ways in, not a sentence.
  const reddit = await context.newPage();
  await reddit.goto(PAGE);
  await reddit.focus("#box");
  await worker.evaluate(async (url) => {
    const [tab] = (await chrome.tabs.query({})).filter((t) => t.url === url);
    await chrome.scripting.executeScript({ target: { tabId: tab!.id }, files: ["/content-scripts/picker.js"] });
  }, PAGE);
  await reddit.waitForTimeout(800);
  // The picker's root is closed: read what it shows from the browser's accessibility tree.
  const cdp = await context.newCDPSession(reddit);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: Array<{ role?: { value?: string }; name?: { value?: string } }> };
  const shown = nodes.filter((n) => n.role?.value === "button").map((n) => n.name?.value);
  assert.ok(shown.includes("Go keep something"), `an empty picker offers to go keep something (buttons: ${shown.join(", ")})`);
  assert.ok(shown.includes("Bring in a pile"), "an empty picker offers to bring in a pile");
  await reddit.screenshot({ path: join(out, "empty-picker.png") });
  await reddit.close();

  // 2. Welcome: keep the drawn picture for real.
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  asked.length = 0;
  await page.goto(`chrome-extension://${id}/welcome.html`);
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await page.getByRole("button", { name: "Kept!" }).waitFor();
  await page.getByRole("heading", { name: /1 of 3 done/ }).waitFor({ timeout: 5000 });

  await page.bringToFront();
  // 3. The shortcut, as the worker passes it on to a page of ours: the picker opens at the reply box.
  // This tab, not the welcome tab the install itself opened.
  const tabId = await page.evaluate(async () => (await (globalThis as unknown as { chrome: { tabs: { getCurrent(): Promise<{ id: number }> } } }).chrome.tabs.getCurrent()).id);
  const reply = await worker.evaluate((tabId) => chrome.runtime.sendMessage({ type: "gonnakeepthis/page-picker", tabId }), tabId);
  assert.deepEqual(reply, { ok: true }, "the welcome page takes the shortcut");
  await page.waitForTimeout(500);
  await page.keyboard.type("sus");
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(out, "picker.png") });
  await page.keyboard.press("Enter");
  await page.getByRole("img", { name: "The picture, in the reply box." }).waitFor();
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByRole("img", { name: "Your reply: the picture you kept." }).waitFor();
  await page.getByRole("heading", { name: /2 of 3 done/ }).waitFor({ timeout: 5000 });
  await page.screenshot({ path: join(out, "sent.png"), fullPage: true });

  // 4. Again after a reload: already kept, straight to the reply.
  await page.reload();
  await page.getByRole("button", { name: "Kept!" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Open the picker" }).isEnabled(), true, "the reply waits, already kept");

  assert.deepEqual(asked, [], "the welcome page asks no site for anything");
  assert.deepEqual(errors, [], "no errors on the welcome page");
  console.log("welcome e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
