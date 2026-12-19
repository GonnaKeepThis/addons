/**
 * AI clean-up behind lifted text, in headless Chromium, against a stand-in
 * for Gemini: without a key the text toolbar says what to connect; with
 * one, "Clean up behind the text" sends the picture, takes back only the
 * lifted area, keeps the clean picture in the library, and the editor
 * carries on with the caption on top of it.
 *
 *   pnpm build && pnpm e2e:clean
 */
import { chromium } from "playwright";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const out = join(import.meta.dirname, "out");
const work = mkdtempSync(join(tmpdir(), "gonnakeepthis-clean-"));
const picture = join(import.meta.dirname, "fixtures/meme.jpg");
const shots = process.env.SHOTS === "1";
const API = "https://generativelanguage.googleapis.com";

// What the stand-in model sends back: the same size, one flat colour.
const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0x3c6e91:s=640x480", "-frames:v", "1", join(work, "clean.png")], { encoding: "utf8" });
assert.equal(r.status, 0, r.stderr);
const cleanPng = readFileSync(join(work, "clean.png")).toString("base64");

const extensionDir = join(work, "extension");
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions.push(`${API}/*`);
writeFileSync(manifestPath, JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(join(work, "profile"), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1360, height: 860 },
  deviceScaleFactor: shots ? 2 : 1,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log("console:", m.text()));
  const translations: string[] = [];
  const sent: Array<{ key: string | undefined; images: number; prompt: string; url: string }> = [];
  await context.route(`${API}/**`, async (route) => {
    // The free key check reads the model's description.
    if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ name: "models/gemini-nano-banana-2.1" }) });
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (route.request().url().includes("gemini-flash-latest")) {
      translations.push(body.contents?.[0]?.parts?.[0]?.text ?? "");
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "LANSĂM VINERI" }] } }] }) });
    }
    const parts = body.contents?.[0]?.parts ?? [];
    sent.push({
      key: route.request().headers()["x-goog-api-key"],
      url: route.request().url(),
      images: parts.filter((p: { inline_data?: unknown }) => p.inline_data).length,
      prompt: parts.map((p: { text?: string }) => p.text ?? "").join(" "),
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: cleanPng } }] } }] }),
    });
  });

  await page.goto(`${base}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles([picture]);
  await panel.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
  await page.locator(".grid .card .card-open").first().dblclick();
  await page.getByRole("link", { name: /^Edit$/ }).last().click();
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  const editorUrl = page.url();

  // 1. No key: the row says what to connect, and links to that setting.
  await page.locator(".hit.found").first().click({ timeout: 40_000 });
  const locked = page.locator(".toolbar-ai.locked");
  await locked.waitFor();
  assert.match(await locked.innerText(), /Needs a .*key in the Control Center, AI/);
  assert.match((await locked.locator("a").getAttribute("href")) ?? "", /options\.html#connect-ai$/);
  if (shots) await page.screenshot({ path: join(out, "clean-1-locked.png") });
  // Translate without a translator here (headless Chromium has none of its own): it says what to connect.
  if (!(await page.evaluate(() => "Translator" in globalThis))) {
    await page.getByRole("button", { name: "Translate" }).click();
    assert.match(await page.locator(".toolbar-ai.locked").first().innerText(), /no translator of its own/);
  }

  // 2. With a key: the row runs, with its price and what leaves the browser.
  // Connect it the way a person would: one sheet, paste any key, see what it switches on.
  const settings = await context.newPage();
  await settings.goto(`${base}/options.html#connect-ai`);
  const sheet = settings.getByRole("dialog");
  // A shape it does not know is asked about, never refused.
  await sheet.getByLabel("API key").fill("zz-0123456789abcdefghijklmnop");
  await sheet.getByText("Whose key is this?").waitFor();
  assert.ok(await sheet.getByRole("button", { name: "Connect" }).isDisabled(), "Connect waits for an owner");
  await sheet.getByRole("radio", { name: "Gemini" }).click();
  assert.ok(await sheet.getByRole("button", { name: "Connect" }).isEnabled(), "an owner is enough to try");
  if (shots) await settings.screenshot({ path: join(out, "clean-0-whose.png") });
  await sheet.getByLabel("API key").fill("AQ.Ab8TEST0123456789abcdefghijklmnopq");
  assert.equal(await sheet.getByText("Whose key is this?").count(), 0, "a known shape needs no question");
  assert.match(await sheet.getByText(/Google Gemini key: picture tools in Make/).innerText(), /Gemini/);
  assert.equal(await sheet.getByText("Read new pictures as I keep them").count(), 0, "no tagging option for a picture key");
  await sheet.getByRole("button", { name: "Connect" }).click();
  await sheet.getByRole("button", { name: "Next" }).click({ timeout: 15_000 });
  const lights = sheet.getByRole("list", { name: "What AI switches on" });
  assert.match(await lights.locator("li.on").allInnerTexts().then((t) => t.join(" | ")), /Clean up, change a part, and Ask[\s\S]*Translate captions/);
  // fal is no longer offered, so no line points at it.
  assert.doesNotMatch(await lights.innerText(), /Cut-outs|fal/);
  assert.match(await sheet.locator(".ai-row").first().innerText(), /Google Gemini/);
  if (shots) await settings.screenshot({ path: join(out, "clean-0-connect.png") });
  await settings.close();
  await page.goto(editorUrl);
  await page.locator(".hit.found").first().click({ timeout: 40_000 });
  const run = page.locator(".toolbar-ai .ai-run");
  assert.match(await run.innerText(), /Clean up behind the text · about \d+¢/);
  assert.match(await page.locator(".toolbar-ai .gk-leaves").innerText(), /to Gemini/);
  if (shots) await page.screenshot({ path: join(out, "clean-2-ready.png") });
  await run.click();
  await page.getByText(/Cleaned up with/).waitFor({ timeout: 20_000 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.key, "AQ.Ab8TEST0123456789abcdefghijklmnopq");
  assert.equal(sent[0]!.images, 1);
  assert.match(sent[0]!.prompt, /remove/i);
  // The device read the clean part and found no lettering: only the quiet second-try offer.
  const afterBar = page.locator(".ai-after");
  await afterBar.waitFor({ timeout: 15_000 });
  assert.match(await afterBar.innerText(), /Not quite right\?[\s\S]*Try sharper · 14¢/);
  assert.equal(await page.locator(".ai-after.loud").count(), 0);

  // The editor carries on over the clean picture: the caption is still there, the lifted line is not offered again.
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  await page.locator(".hit.caption").first().click();
  assert.equal(await page.locator(".toolbar-text").inputValue(), "DEPLOY ON FRIDAY");
  assert.equal(await page.locator(".toolbar-ai").count(), 0, "nothing left to clean");
  // With the caption out of the way: only the lifted area came from the model
  await page.keyboard.press("Escape");
  await page.locator(".hit.caption").first().click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.waitForTimeout(300);
  // Only the lifted area came from the model: a corner is still the original picture, the area is the model's colour.
  const px = await page.locator(".editor canvas.picture").evaluate((c: HTMLCanvasElement) => {
    const g = c.getContext("2d")!;
    const at = (x: number, y: number) => [...g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3)];
    return { corner: at(0.02, 0.5), gap: at(0.5, 0.11) };
  });
  console.log(px);
  const model = [0x3c, 0x6e, 0x91];
  const near = (a: number[]) => a.every((v, i) => Math.abs(v - model[i]!) < 12);
  assert.ok(!near(px.corner), "the rest of the picture is untouched");
  assert.ok(near(px.gap), "the gap above the caption is from the clean copy");
  if (shots) await page.screenshot({ path: join(out, "clean-3-done.png") });
  await page.keyboard.press("Control+z");
  await page.locator(".hit.caption").first().waitFor();

  // Translate the caption with the connected model: the words change, one undo step.
  await page.locator(".hit.caption").first().click();
  await page.getByRole("button", { name: "Translate" }).click();
  assert.match(await page.locator(".toolbar-ai.languages .gk-leaves").innerText(), /to Gemini/);
  if (shots) await page.screenshot({ path: join(out, "clean-4-translate.png") });
  await page.getByRole("menuitem", { name: "Romanian" }).click();
  await page.waitForFunction(() => (document.querySelector(".toolbar-text") as HTMLInputElement | null)?.value === "LANSĂM VINERI", undefined, { timeout: 10_000 });
  assert.equal(translations.length, 1);
  assert.match(translations[0]!, /into Romanian[\s\S]*DEPLOY ON FRIDAY/);
  await page.keyboard.press("Escape");

  // A box with AI: put something else there. Only the box comes back from the model.
  await page.keyboard.press("h");
  const hidden = page.getByRole("toolbar", { name: "Hidden part" });
  await hidden.getByLabel("Put there instead").fill("a party hat");
  assert.match(await hidden.locator(".ai-run").innerText(), /Change with AI · about \d+¢/);
  if (shots) await page.screenshot({ path: join(out, "clean-5-area.png") });
  await hidden.locator(".ai-run").click();
  await page.getByText(/Changed with/).waitFor({ timeout: 20_000 });
  assert.equal(sent.length, 2);
  assert.match(sent[1]!.prompt, /from 36% to 64% across[\s\S]*a party hat/);
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  assert.equal(await page.locator(".hit.area").count(), 0, "the box is gone, its inside came from the model");
  const mid = await page.locator(".editor canvas.picture").evaluate((c: HTMLCanvasElement) => [...c.getContext("2d")!.getImageData(Math.round(c.width / 2), Math.round(c.height * 0.44), 1, 1).data.slice(0, 3)]);
  assert.ok(near(mid), `the box's inside is the model's: ${mid}`);

  // Ask: any change in the user's words; the picture comes back whole, the caption stays on top.
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const askPop = page.getByRole("dialog", { name: "Ask for a change" });
  await askPop.getByLabel("What should change").fill('make it look like a 90s VHS still that says "BE KIND REWIND"');
  if (shots) await page.screenshot({ path: join(out, "clean-6-ask.png") });
  await askPop.getByRole("button", { name: /Ask · about/ }).click();
  await page.getByText(/Done with/).waitFor({ timeout: 20_000 });
  assert.equal(sent.length, 3);
  assert.match(sent[2]!.prompt, /Using the provided image: make it look like a 90s VHS still/);
  await page.locator(".hit.caption").first().waitFor({ timeout: 15_000 });
  // The stand-in model wrote no words. Reading nothing proves nothing, so the offer stays quiet.
  const quiet = page.locator(".ai-after");
  await quiet.waitFor({ timeout: 15_000 });
  assert.equal(await page.locator(".ai-after.loud").count(), 0, "no alarm without a misread");
  assert.match(sent[2]!.prompt, /Text will be laid over the area from [\s\S]*put nothing new there/, "Ask keeps the captions clear");
  if (shots) await page.screenshot({ path: join(out, "clean-7-sharper.png") });
  await quiet.getByRole("button", { name: /Try sharper · 14¢/ }).click();
  await page.getByText(/Done with Nano Banana Pro/).waitFor({ timeout: 20_000 });
  assert.equal(sent.length, 4);
  assert.match(sent[3]!.url, /gemini-3-pro-image/, "the second try runs on the stronger model");
  assert.equal(sent[3]!.prompt, sent[2]!.prompt, "the same request, from the same picture");
  await page.locator(".hit.caption").first().waitFor({ timeout: 15_000 });
  // Pro is the top: nothing more to offer.
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".ai-after").count(), 0);
  // The header's Undo steps back past the AI run, long after the toast is gone.
  const headerUndo = page.getByRole("button", { name: "Undo", exact: true }).first();
  assert.ok(await headerUndo.isEnabled(), "Undo reaches back past an AI run");
  await page.locator(".editor header").getByRole("button", { name: "Undo" }).click();
  await page.locator(".ai-after").waitFor({ timeout: 15_000 });
  assert.match(await page.locator(".ai-after").innerText(), /Try sharper/, "back on the fast result, with its offer");
  // Redo brings the stronger model's picture back, without another run.
  await page.locator(".editor header").getByRole("button", { name: "Redo" }).click();
  await page.locator(".hit.caption").first().waitFor({ timeout: 15_000 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".ai-after").count(), 0, "back on the Pro result");
  assert.equal(sent.length, 4, "redo sends nothing");
  await page.getByRole("button", { name: /^Keep/ }).click();
  await page.locator(".kept-banner").waitFor({ timeout: 15_000 });
  await page.goto(`${base}/library.html`);
  // The stand-in sends the same picture twice, so the second try is the same library item.
  // The meme, the clean pictures and the edit are five files and one picture: one tile.
  await page.waitForFunction(() => document.querySelector(".grid .card.stacked .versions-badge")?.textContent?.trim() === "5 versions", undefined, { timeout: 15_000 });
  assert.equal(await page.locator(".grid .card").count(), 1);
  assert.deepEqual(errors, []);
  console.log("clean e2e: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
