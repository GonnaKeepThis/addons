/**
 * Enter does what the primary button does, and a sheet's first field has
 * focus when it opens: Link another device (passphrase), Link this device
 * (code pasted, phrase), and a Settings section (Sync's form). No network:
 * the bucket address is never reached, the failure message proves the
 * action ran.
 *
 *   pnpm build && pnpm e2e:enter
 */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { encodeLink } from "../../apps/extension/lib/device-link";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void>; remove(key: string): Promise<void> } } };

const extensionDir = builtExtension("chrome");
const BUCKET = {
  enabled: true, preset: "r2" as const, endpoint: "https://nowhere.invalid", region: "auto", bucket: "memes", prefix: "gonnakeepthis/",
  accessKeyId: "a", secretAccessKey: "b", autoSyncMinutes: 0, pathStyle: true, encrypt: true, masterKey: "k",
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.route("https://nowhere.invalid/**", (route) => route.abort());

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);

  // Link another device: the passphrase has focus; Enter makes the code (here: fails to reach the bucket).
  await page.goto(`${base}/options.html`);
  await page.evaluate((s) => chrome.storage.local.set({ "gonnakeepthis:remote-storage": s }), BUCKET);
  await page.goto(`${base}/options.html#link-browser`);
  const maker = page.getByRole("dialog", { name: "Sync", exact: true }).getByRole("region", { name: "Link another device" });
  await maker.waitFor();
  await page.waitForTimeout(300);
  assert.equal(await focusedLabel(), "Passphrase", "the passphrase field has focus");
  await page.keyboard.type("wrong passphrase");
  await page.keyboard.press("Enter");
  await maker.locator(".error").waitFor({ timeout: 15_000 });
  console.log("link another browser: Enter ran Make a link code");

  // Link this device with a pasted code: the phrase has focus; Enter links (here: wrong phrase).
  await page.evaluate(() => chrome.storage.local.remove("gonnakeepthis:remote-storage"));
  const code = await encodeLink({ ...BUCKET, encrypt: false, from: "Firefox on Mac" }, "right words here");
  // Arriving with a code (a fresh page, as from a pasted link; the Sync sheet is open from the step before).
  await page.goto(`${base}/options.html#join-sync?code=${encodeURIComponent(code)}`);
  const join = page.getByRole("dialog", { name: "Sync", exact: true }).getByRole("region", { name: "Link this device" });
  await join.waitFor();
  await page.waitForTimeout(300);
  assert.equal(await focusedLabel(), "Phrase", "the phrase field has focus");
  await page.keyboard.type("not the words");
  await page.keyboard.press("Enter");
  await join.getByText("That phrase does not open this code").waitFor({ timeout: 15_000 });
  console.log("link this browser: Enter ran Link this device");
  await page.keyboard.press("Escape");
  await join.waitFor({ state: "detached" });
  console.log("Esc closed the sheet");

  // A Settings section: Enter in the Sync form saves.
  await page.goto(`${base}/options.html#sync-settings`);
  const section = page.locator("section#sync");
  await section.locator("details.by-hand summary").click();
  const bucket = section.locator("label.field:has(> span:text-is('Bucket')) input");
  await bucket.fill("memes");
  await bucket.press("Enter");
  await section.locator(".status").first().waitFor({ timeout: 10_000 });
  console.log("settings: Enter in a section's field ran its Save");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
