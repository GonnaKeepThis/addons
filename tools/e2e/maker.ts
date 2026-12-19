/**
 * The GIF maker in headless Chromium: a video imported into the library,
 * "Make" from its detail, a caption and a sticker, Keep, and the made
 * GIF back in the library with its recipe ("Edit again").
 *
 *   pnpm build && pnpm e2e:maker
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
const clip = join(import.meta.dirname, "fixtures/zoom.webm");
const shots = process.env.SHOTS === "1";

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1360, height: 860 },
  deviceScaleFactor: shots ? 2 : 1,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  process.on("exit", () => errors.length && console.log("page errors:", errors));
  await page.goto(`${base}/library.html`);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Import/ }).click();
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.locator("input[multiple]").setInputFiles([clip]);
  await panel.getByRole("button", { name: "Done" }).click({ timeout: 20_000 });
  await page.locator(".grid .card").first().waitFor();
  await page.locator(".grid .card .card-open").first().dblclick();
  await page.getByRole("link", { name: "Make", exact: true }).last().click();

  // The editor opens on the video, playing a few seconds.
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  await page.locator(".film img").first().waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => /KB|MB/.test(document.querySelector(".est b")?.textContent ?? ""), undefined, { timeout: 15_000 });
  if (shots) await page.screenshot({ path: join(out, "maker-1-editor.png") });

  // Text: T, type, then a sticker.
  await page.keyboard.press("t");
  // Typed key by key, as a person does: the field must keep focus between letters.
  await page.keyboard.type("când vine șeful", { delay: 40 });
  assert.equal(await page.locator(".toolbar-text").inputValue(), "când vine șeful");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Sticker/ }).click();
  await page.getByRole("button", { name: "😂" }).click();
  await page.getByRole("radio", { name: /boomerang/ }).click();
  await page.waitForTimeout(400);
  await page.locator(".hit.caption").first().click();
  await page.waitForTimeout(200);
  if (shots) await page.screenshot({ path: join(out, "maker-2-text.png") });
  await page.keyboard.press("Escape");

  // Crop.
  await page.locator("details.fine summary").click();
  await page.getByRole("button", { name: /Crop/ }).click();
  await page.getByRole("button", { name: "Square" }).click();
  await page.waitForTimeout(300);
  if (shots) await page.screenshot({ path: join(out, "maker-3-crop.png") });
  await page.getByRole("button", { name: "Done" }).click();

  // Undo puts the crop back; redo brings it again.
  const size = () => page.locator(".est").innerText();
  const cropped = await size();
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(150);
  assert.notEqual(await size(), cropped, "undo changes the size back");
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(150);
  assert.equal((await size()).includes("270×270"), true, `square after redo: ${await size()}`);

  await page.getByRole("button", { name: /^Keep/ }).click();
  await page.locator(".kept-banner").waitFor({ timeout: 60_000 });
  assert.match(await page.locator(".kept-banner").innerText(), /In your library/);
  if (shots) await page.screenshot({ path: join(out, "maker-4-kept.png") });
  const stats = await page.locator(".stats").innerText();
  assert.match(stats, /270×270/);

  // "Show in library" opens the library with this GIF's detail open.
  await page.getByRole("link", { name: "Show in library" }).click();
  await page.getByRole("link", { name: "Edit again" }).waitFor({ timeout: 10_000 });
  assert.doesNotMatch(page.url(), /item=/, "the address is tidied once it is open");

  // Back in the library: two items, the made one can be edited again.
  await page.goto(`${base}/library.html`);
  await page.locator(".grid .card").nth(1).waitFor({ timeout: 10_000 });
  // Whichever card is the made GIF has "Edit again"; the video has "Make".
  let found = false;
  for (let i = 0; i < 2 && !found; i++) {
    await page.locator(".grid .card .card-open").nth(i).focus();
    await page.keyboard.press("Enter");
    found = await page.getByRole("link", { name: "Edit again" }).waitFor({ timeout: 2500 }).then(() => true, () => false);
    if (!found && shots) await page.screenshot({ path: join(out, `maker-detail-${i}.png`) });
    if (!found) await page.keyboard.press("Escape");
  }
  assert.ok(found, "the made GIF offers Edit again");
  // It and its video belong together: a row in the panel, a badge on the cards.
  assert.match((await page.locator(".same-page h3").textContent()) ?? "", /From the same (file|video) · 1 more/);
  assert.equal(await page.locator(".page-badge").count(), 2);
  if (shots) await page.screenshot({ path: join(out, "maker-5-same-page.png") });
  await page.getByRole("link", { name: "Edit again" }).click();
  await page.locator(".editor canvas.picture").waitFor({ timeout: 15_000 });
  assert.match((await page.locator(".topbar .title b").textContent()) ?? "", /^Editing/);
  assert.equal(await page.locator(".lane-bar.caption").count(), 1, "the caption came back");
  // A hidden part gets its own lane like captions and stickers; Delete takes it away again.
  await page.locator(".editor canvas.picture").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press("h");
  await page.locator(".lane-bar.area").waitFor({ timeout: 3000 });
  assert.match(await page.locator(".lane-bar.area").innerText(), /Blur/);
  await page.getByRole("toolbar", { name: "Hidden part" }).getByRole("button", { name: "Delete" }).click();
  assert.equal(await page.locator(".lane-bar.area").count(), 0, "the hidden part is gone");
  // With changes not kept yet, Escape with nothing to close asks instead of leaving.
  await page.locator("body").focus().catch(() => undefined);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(".gk-toast", { hasText: "Your changes are not kept yet." }).waitFor({ timeout: 3000 });
  assert.match(page.url(), /maker\.html/, "Escape did not drop the changes");
  // The editor lists the GIFs cut from this video.
  await page.locator(".cuts .cut").first().waitFor({ timeout: 5000 });

  // A crop that moves: drag the box at one moment, then at another.
  await page.waitForTimeout(600);
  await page.keyboard.press("c");
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole("button", { name: "Pause" }).count(), 0, "cropping pauses the preview");
  const strip = page.locator(".strip");
  const seekTo = async (share: number) => {
    const sb = (await strip.boundingBox())!;
    await page.mouse.click(sb.x + sb.width * share, sb.y + sb.height / 2);
  };
  const dragBox = async (dx: number) => {
    const b = (await page.locator(".crop-box").boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx / 2, b.y + b.height / 2, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  };
  await seekTo(0.25);
  await dragBox(-60);
  await seekTo(0.6);
  assert.notEqual(await page.locator(".controls .time b").innerText(), "0:01.00", "a click inside the clip seeks");
  await dragBox(120);
  await page.getByText(/The crop now moves between 2 points/).waitFor({ timeout: 3000 });
  assert.equal(await page.locator(".crop-lane .crop-key").count(), 2, "two crop points on the lane");
  if (shots) await page.screenshot({ path: join(out, "maker-8-points.png") });
  // While it moves, a corner zooms even when pulled straight down, and an edge changes the shape of every point.
  const cropSize = async () => {
    const [w = 0, h = 0] = (await page.locator(".crop-size").innerText()).split(/[×\s]/).map(Number);
    return { w, h };
  };
  const pull = async (sel: string, dx: number, dy: number) => {
    const b = (await page.locator(sel).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  };
  await pull(".crop-handle.se", -40, -40);
  const small = await cropSize();
  await pull(".crop-handle.se", 0, 30);
  const tall = await cropSize();
  assert.ok(tall.h > small.h && tall.w > small.w, `a corner pulled down zooms: ${JSON.stringify([small, tall])}`);
  await pull(".crop-edge.s", 0, -30);
  const flat = await cropSize();
  assert.ok(flat.h < tall.h && flat.w === tall.w, `the bottom edge changes only the height: ${JSON.stringify([tall, flat])}`);
  assert.equal(await page.locator(".crop-lane .crop-key").count(), 2, "still two points");
  await pull(".crop-edge.e", -20, 0);
  assert.ok((await cropSize()).w < flat.w, "the right edge changes the width");
  // Follow this, from the second point.
  await page.getByRole("button", { name: "Follow this" }).click();
  await page.getByRole("button", { name: "Follow this" }).waitFor({ timeout: 60_000 });
  const tracked = await page.locator(".crop-lane .crop-track").count();
  console.log(`follow: ${tracked ? "tracked" : "no track"}, points ${await page.locator(".crop-lane .crop-key").count()}`);
  if (shots) await page.screenshot({ path: join(out, "maker-9-follow.png") });
  await page.getByRole("button", { name: "Done" }).click();

  // Play goes where you expect: from the playhead inside the section, from its start when the playhead is outside,
  // and moving the section brings the playhead along.
  const shown = async () => {
    const [m = "0", rest = "0"] = (await page.locator(".controls .time b").innerText()).split(":");
    return Math.round((Number(m) * 60 + Number(rest)) * 1000);
  };
  const playABit = async () => {
    await page.keyboard.press(" ");
    await page.waitForTimeout(350);
    await page.keyboard.press(" ");
    await page.waitForTimeout(100);
    return shown();
  };
  const win = page.locator(".clip-window");
  const sb = (await strip.boundingBox())!;
  let wb = (await win.boundingBox())!;
  await page.mouse.click(wb.x + 3, sb.y + sb.height / 2);
  const startAt = await shown();
  await page.mouse.click(sb.x + 2, sb.y + sb.height / 2);
  assert.ok((await shown()) < startAt, "the playhead is before the section");
  const fromOutside = await playABit();
  assert.ok(fromOutside >= startAt - 80 && fromOutside < startAt + 1500, `played from the section's start: ${startAt} -> ${fromOutside}`);
  await page.mouse.click(wb.x + wb.width * 0.5, sb.y + sb.height / 2);
  const mid = await shown();
  const fromInside = await playABit();
  assert.ok(fromInside >= mid - 80 && fromInside < mid + 1500, `played from the playhead: ${mid} -> ${fromInside}`);
  await page.mouse.click(wb.x + wb.width * 0.3, sb.y + sb.height / 2);
  const before = await shown();
  const dx = sb.width * 0.1;
  await page.mouse.move(wb.x + wb.width * 0.6, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(wb.x + wb.width * 0.6 + dx / 2, sb.y + sb.height / 2, { steps: 3 });
  await page.mouse.move(wb.x + wb.width * 0.6 + dx, sb.y + sb.height / 2, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  wb = (await win.boundingBox())!;
  const moved = await shown();
  assert.ok(moved > before + 200, `the playhead came along with the section: ${before} -> ${moved}`);
  const afterMove = await playABit();
  assert.ok(afterMove >= moved - 80, `played from where the playhead went: ${moved} -> ${afterMove}`);

  // Video output.
  await page.getByRole("radio", { name: /Video/ }).click();
  await page.getByRole("button", { name: /^Keep/ }).click();
  await page.locator(".kept-banner").waitFor({ timeout: 60_000 });
  assert.match(await page.locator(".stats").innerText(), /MP4|WebM/);
  assert.equal(await page.locator(".result-side .cuts .cut").count(), 2, "both cuts listed after Keep");
  if (shots) await page.screenshot({ path: join(out, "maker-6-cuts.png") });

  // The badge filters the library to that video and what was cut from it.
  await page.goto(`${base}/library.html`);
  await page.locator(".page-badge").first().click();
  await page.locator(".search .token").waitFor({ timeout: 5000 });
  assert.equal(await page.locator(".grid .card").count(), 3);
  if (shots) await page.screenshot({ path: join(out, "maker-7-filter.png") });

  assert.deepEqual(errors, [], "no page errors");
  console.log("maker: ok");
} catch (error) {
  failed = true;
  console.error(error);
  const page = context.pages().find((p) => p.url().includes("library") || p.url().includes("maker"));
  if (page) await page.screenshot({ path: join(out, "maker-failure.png") }).catch(() => undefined);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
