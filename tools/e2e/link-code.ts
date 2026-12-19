/**
 * A second browser without sync: the link code is the first thing in Settings
 * → Sync and in the Sync sheet, and a code pasted into the library's command
 * bar or anywhere on the Settings page opens "Link this device" with it
 * filled in. No network.
 *
 *   pnpm build && pnpm e2e:link-code
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { encodeLink, randomPhrase } from "../../apps/extension/lib/device-link";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");

const code = await encodeLink(
  {
    preset: "r2",
    endpoint: "https://example.r2.cloudflarestorage.com",
    region: "auto",
    bucket: "memes",
    prefix: "gonnakeepthis/",
    pathStyle: true,
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secret",
    autoSyncMinutes: 15,
    encrypt: false,
    from: "Firefox on Mac",
  },
  randomPhrase(),
);
// Nothing about the bucket is readable in the code.
assert.ok(!Buffer.from(code.slice(9), "base64url").toString("latin1").includes("memes"));

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1000, height: 1300 },
  deviceScaleFactor: Number(process.env.SCALE ?? 1),
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();

  // Settings → Sync on a browser that never synced: the paste box first, the raw form folded.
  await page.goto(`${base}/options.html#sync-settings`);
  const section = page.locator("section#sync");
  const box = section.getByRole("textbox", { name: "Link code" });
  await box.waitFor();
  assert.equal(await section.locator("details.by-hand").getAttribute("open"), null, "raw form folded away");
  await section.screenshot({ path: join(out, "link-code-sync-section.png") });

  // Pasting there opens the sheet with the code in it.
  await box.fill(`here you go: ${code}`);
  // The Sync sheet, on its "Link this device" step.
  const linkStep = (p: typeof page) => p.getByRole("dialog", { name: "Sync", exact: true }).getByRole("region", { name: "Link this device" });
  const sheet = linkStep(page);
  await sheet.waitFor();
  assert.equal(await sheet.getByRole("textbox", { name: "Link code" }).inputValue(), code);
  // The sheet moves focus on a timer once its content arrives: wait for it, as a person would.
  const phrase = sheet.getByRole("textbox", { name: "Phrase" });
  let focused = false;
  for (const until = Date.now() + 2000; !focused && Date.now() < until; await page.waitForTimeout(20)) focused = await phrase.evaluate((e) => e === document.activeElement);
  assert.ok(focused, "phrase focused");
  await sheet.screenshot({ path: join(out, "link-code-sheet.png") });
  await page.keyboard.press("Escape");

  // The Sync card's sheet leads with the paste box too.
  await page.goto(`${base}/options.html#connect-sync`);
  const choice = page.getByRole("dialog", { name: "Sync", exact: true });
  await choice.waitFor();
  await choice.screenshot({ path: join(out, "link-code-sync-sheet.png") });
  await choice.getByRole("textbox", { name: /Paste its link code/ }).fill(code);
  await linkStep(page).waitFor();
  await page.keyboard.press("Escape");

  // Pasted anywhere on the page.
  await page.goto(`${base}/options.html`);
  await page.locator("#cc-title").waitFor();
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  }, code);
  await linkStep(page).waitFor();

  // The library's command bar.
  await page.goto(`${base}/library.html`);
  await page.locator("main, .empty, .grid").first().waitFor();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const bar = page.getByRole("dialog", { name: "Commands and search" });
  await bar.getByRole("textbox").fill(code);
  const opened = context.waitForEvent("page");
  await bar.getByRole("option", { name: "Link this device with this code" }).click();
  const settings = await opened;
  const joined = linkStep(settings);
  await joined.waitFor();
  assert.equal(await joined.getByRole("textbox", { name: "Link code" }).inputValue(), code);
  console.log("link code: section, sheet, paste anywhere and command bar all open Link this device");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
