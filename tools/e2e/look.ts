/**
 * End-to-end check of the Look setting in headless Chromium: a fresh device
 * shows Day; the bundled typefaces load (Romanian included) from the
 * extension itself; switching the setting turns open pages live, without a
 * reload; System follows the computer's light or dark. Leaves screenshots of
 * the library and Settings in both looks in tools/e2e/out/look-*.png, and a
 * report of text below the type floor (prose 15px, facts 12px) per page in
 * tools/e2e/out/type-floor.txt (a report for now: pages are being redrawn).
 * No network.
 *
 *   pnpm build && pnpm e2e look
 */
import { chromium, type Page } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const extensionDir = builtExtension("chrome");
const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 860 },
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
    return route.fulfill({ status: 404, body: "" });
  });
  const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
  const setLook = (look: string) => worker.evaluate((l) => chrome.storage.local.set({ look: l }), look);

  // A fresh device: Day.
  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  await library.waitForLoadState("networkidle");
  assert.equal(await theme(library), "day", "a fresh device shows Day");

  // Each look's faces load from the extension, Romanian included.
  const loaded = async (page: Page, faces: string[]) =>
    page.evaluate(async (fs) => {
      const sample = "Păstrează ași țânțarii în Brașov";
      await Promise.all(fs.map((f) => document.fonts.load(f, sample)));
      return fs.filter((f) => !document.fonts.check(f, sample));
    }, faces);
  const fontOf = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).fontFamily);
  assert.deepEqual(await loaded(library, ['600 20px "GK Newsreader"', '400 14px "GK Newsreader"', '400 12px "GK Plex Mono"']), [], "day faces load");
  assert.match(await fontOf(library, "h1, h2, .gk-wordmark"), /GK Newsreader/);
  await library.screenshot({ path: join(out, "look-library-day.png") });

  // Night, live: the open page turns without a reload.
  await setLook("night");
  await library.waitForFunction(() => document.documentElement.dataset.theme === "night");
  assert.deepEqual(await loaded(library, ['900 20px "GK Archivo"', '400 14px "GK Archivo"', '400 12px "GK Space Mono"']), [], "night faces load");
  assert.match(await fontOf(library, "h1, h2, .gk-wordmark"), /GK Archivo/);
  await library.screenshot({ path: join(out, "look-library-night.png") });

  // A page opened later starts in Night straight away.
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/options.html`);
  assert.equal(await theme(settings), "night", "a new page starts in the chosen look");
  await settings.waitForLoadState("networkidle");
  await settings.screenshot({ path: join(out, "look-settings-night.png"), fullPage: false });
  await setLook("day");
  await settings.waitForFunction(() => document.documentElement.dataset.theme === "day");
  await settings.screenshot({ path: join(out, "look-settings-day.png"), fullPage: false });

  // System follows the computer, live.
  await setLook("system");
  await library.emulateMedia({ colorScheme: "light" });
  await library.waitForFunction(() => document.documentElement.dataset.theme === "day");
  await library.emulateMedia({ colorScheme: "dark" });
  await library.waitForFunction(() => document.documentElement.dataset.theme === "night");

  // Text below the type floor, per page (a report, not yet a failure).
  const floor: string[] = [];
  for (const path of ["options.html", "library.html", "welcome.html", "popup.html", "sidepanel.html", "maker.html"]) {
    const p = await context.newPage();
    await p.goto(`chrome-extension://${extensionId}/${path}`);
    await p.waitForLoadState("networkidle");
    const small = await p.evaluate(() => {
      const out: Record<string, number> = {};
      for (const el of document.querySelectorAll("body *")) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 1);
        if (!own || !el.getClientRects().length || el.closest(".gk-visually-hidden")) continue;
        const cs = getComputedStyle(el);
        const size = parseFloat(cs.fontSize);
        const facts = /Mono|monospace/.test(cs.fontFamily);
        // A row's second line is a caption: 13px is its floor in both faces. Running sentences elsewhere: 15px.
        const caption = !!el.closest(".gk-row-line");
        if (size >= (caption ? 13 : facts ? 12 : 15)) continue;
        const key = `${facts ? "facts" : "prose"} ${size}px ${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")} in .${String(el.parentElement?.className ?? "").split(" ")[0]}`;
        out[key] = (out[key] ?? 0) + 1;
      }
      return out;
    });
    for (const [k, n] of Object.entries(small)) floor.push(`${path}  ${k}  x${n}`);
    // Mono is for the terse fact only: a clause or a sentence in the facts face fails.
    const monoSentences = await p.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll("body *")) {
        if (!el.getClientRects().length || el.closest(".gk-visually-hidden, .gk-eyebrow, kbd, code, pre, input, textarea")) continue;
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? "").join("").trim();
        // A line of facts joined by " · " is judged fact by fact: "12 kept · 3 MB · version 0.4.8312" is terse, however long the version grows.
        if (own.split(" · ").every((fact) => fact.length <= 30 || fact.split(/\s+/).length < 4)) continue;
        if (/Mono|monospace/.test(getComputedStyle(el).fontFamily)) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")}: ${own.slice(0, 60)}`);
      }
      return out;
    });
    assert.deepEqual(monoSentences, [], `${path}: sentences in the facts face`);
    await p.close();
  }
  writeFileSync(join(out, "type-floor.txt"), floor.join("\n") + "\n");

  assert.deepEqual(fetched, [], "no network");
  console.log("look: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
