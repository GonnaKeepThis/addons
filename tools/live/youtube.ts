/**
 * Live check of taking from YouTube (lib/video-take.ts) on the real site, in
 * Chromium (Playwright) and the real Firefox (Selenium), each in a fresh
 * throwaway profile with the built add-on and YouTube granted up front.
 * One public video (Big Buck Bunny), one page load per browser, gentle.
 * Shots go to $OUT (default /tmp/gk-live).
 *
 *   pnpm build && pnpm --filter @gonnakeepthis/extension build:firefox
 *   tsx tools/live/youtube.ts [chrome|firefox]      (HEADLESS=1 to hide the windows)
 */
import { chromium } from "playwright";
import { Builder, By, Key, until } from "selenium-webdriver";
import { Options, ServiceBuilder, type Driver } from "selenium-webdriver/firefox.js";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { zipSync } from "fflate";
import { builtExtension } from "../ext-dir";

const OUT = process.env.OUT ?? "/tmp/gk-live";
mkdirSync(OUT, { recursive: true });
const VIDEO = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
const headless = process.env.HEADLESS === "1";
const which = process.argv[2];
const report: Record<string, unknown> = {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Page-side helpers, as strings so both drivers can run them. */
const JS = {
  play: `const b=document.querySelector('.ytp-play-button');const v=document.querySelector('video.html5-main-video');if(v&&v.paused&&b)b.click();return !!b`,
  consent: `const b=[...document.querySelectorAll('button')].find(b=>/^(Reject|Alle ablehnen|Respingeți)/i.test((b.getAttribute('aria-label')||b.textContent||'').trim()));if(b){b.click();return true}return false`,
  state: `const v=document.querySelector('video.html5-main-video');return v?{t:v.currentTime,paused:v.paused,w:v.videoWidth,ad:!!document.querySelector('.ad-showing')}:null`,
  stickers: `const r=document.querySelector('gonnakeepthis-video')?.shadowRoot;return r?[...r.querySelectorAll('button')].filter(b=>b.offsetParent!==null||getComputedStyle(b.parentElement).display!=='none').map(b=>b.textContent):null`,
  click: `const r=document.querySelector('gonnakeepthis-video')?.shadowRoot;const b=[...(r?.querySelectorAll('button')??[])].find(b=>b.textContent===arguments[0]);if(b){b.click();return true}return false`,
  toast: `const r=document.querySelector('gonnakeepthis-toast')?.shadowRoot;return r?(r.querySelector('.title')?.textContent+' | '+r.querySelector('.sub')?.textContent):null`,
  strip: `const r=document.querySelector('gonnakeepthis-cut')?.shadowRoot;return r?r.querySelector('.facts')?.textContent:null`,
};
const LIBRARY = `return new Promise((ok)=>{const q=indexedDB.open('gonnakeepthis-library');q.onsuccess=()=>{const db=q.result;if(!db.objectStoreNames.contains('captures'))return ok([]);const g=db.transaction('captures').objectStore('captures').getAll();g.onsuccess=()=>ok(g.result.map(c=>({site:c.source.site,permalink:c.source.permalink,author:c.source.author,title:c.context.postTitle,mime:c.media.mimeType,bytes:c.media.size,format:c.made&&c.made.recipe.format})))}})`;

async function chrome() {
  const ext = mkdtempSync(join(tmpdir(), "gk-live-ext-"));
  cpSync(builtExtension("chrome"), ext, { recursive: true });
  const m = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
  m.host_permissions.push("https://www.youtube.com/*");
  writeFileSync(join(ext, "manifest.json"), JSON.stringify(m));
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gk-live-")), {
    channel: "chromium",
    headless,
    viewport: { width: 1400, height: 900 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const r: Record<string, unknown> = {};
  const errors: string[] = [];
  try {
    const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { set(i: object): Promise<void> } } } }).chrome.storage.local.set({ "gonnakeepthis:sites": ["youtube"] }));
    await sleep(800);
    const page = await ctx.newPage();
    page.on("console", (msg) => /gonnakeepthis|video\.js/i.test(msg.text()) && ["error", "info", "warning"].includes(msg.type()) && errors.push(`${msg.type()}: ${msg.text()}`));
    await page.goto(VIDEO);
    for (let i = 0; i < 16 && !r.consent; i++) {
      await sleep(500);
      r.consent = await page.evaluate(`(()=>{${JS.consent}})()`);
    }
    await sleep(1500);
    await page.evaluate(`(()=>{const v=document.querySelector('video.html5-main-video');v.currentTime=60;})()`);
    await page.evaluate(`(()=>{${JS.play}})()`);
    await sleep(3000);
    r.state = await page.evaluate(`(()=>{${JS.state}})()`);
    await page.mouse.move(500, 300);
    await page.mouse.move(520, 320);
    await sleep(500);
    r.stickers = await page.evaluate(`(()=>{${JS.stickers}})()`);
    await page.screenshot({ path: join(OUT, "chrome-1-stickers.png") });
    r.keep = await page.evaluate(`((a)=>{${JS.click}})("Keep")`.replace("arguments[0]", "a"));
    await sleep(4000);
    r.keepToast = await page.evaluate(`(()=>{${JS.toast}})()`);
    await page.mouse.move(520, 340);
    await sleep(300);
    await page.evaluate(`((a)=>{${JS.click}})("GIF")`.replace("arguments[0]", "a"));
    await sleep(800);
    r.strip = await page.evaluate(`(()=>{${JS.strip}})()`);
    await page.screenshot({ path: join(OUT, "chrome-2-strip.png") });
    const opened = ctx.waitForEvent("page", { timeout: 40_000 });
    await page.keyboard.press("Enter");
    await sleep(2500);
    await page.screenshot({ path: join(OUT, "chrome-3-taking.png") });
    const maker = await opened;
    await maker.waitForFunction(() => / · Make$/.test(document.title), undefined, { timeout: 40_000 });
    r.makerTitle = await maker.title();
    r.makerEst = await maker.locator(".est").innerText().catch(() => "?");
    r.pageAfter = await page.evaluate(`(()=>{${JS.state}})()`);
    await maker.screenshot({ path: join(OUT, "chrome-4-maker.png") });
    await maker.getByRole("button", { name: /^Keep/ }).click();
    await maker.locator(".kept-banner").waitFor({ timeout: 90_000 });
    r.library = await maker.evaluate(`(()=>{${LIBRARY}})()`);
    r.errors = errors;
  } catch (e) {
    r.failed = String(e);
    r.errors = errors;
  } finally {
    await ctx.close();
  }
  report.chrome = r;
}

async function firefox() {
  const dir = builtExtension("firefox");
  const files: Record<string, Uint8Array> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files[relative(dir, p)] = readFileSync(p);
    }
  };
  walk(dir);
  const m = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  m.permissions = [...(m.permissions ?? []), "https://www.youtube.com/*"];
  files["manifest.json"] = new TextEncoder().encode(JSON.stringify(m));
  const xpi = join(mkdtempSync(join(tmpdir(), "gk-live-ff-")), "gk.xpi");
  writeFileSync(xpi, zipSync(files));
  const UUID = "5d1c3a8e-0b7f-4c2a-9e61-6f4a2b8d0c17";
  const options = new Options()
    .setBinary(process.env.FIREFOX ?? "/Applications/Firefox.app/Contents/MacOS/firefox")
    .setPreference("extensions.webextensions.uuids", JSON.stringify({ [m.browser_specific_settings.gecko.id]: UUID }))
    .setPreference("media.autoplay.default", 0)
    .windowSize({ width: 1400, height: 950 });
  options.addArguments("-no-remote", "-new-instance");
  if (headless) options.addArguments("-headless");
  const driver = (await new Builder().forBrowser("firefox").setFirefoxOptions(options).setFirefoxService(new ServiceBuilder().addArguments("--allow-system-access")).build()) as Driver;
  const r: Record<string, unknown> = {};
  try {
    await driver.installAddon(xpi, true);
    await driver.get(`moz-extension://${UUID}/library.html`);
    await driver.executeAsyncScript(`const done=arguments[arguments.length-1];browser.storage.local.set({"gonnakeepthis:sites":["youtube"]}).then(()=>done(true))`);
    await sleep(800);
    await driver.get(VIDEO);
    for (let i = 0; i < 16 && !r.consent; i++) {
      await sleep(500);
      r.consent = await driver.executeScript(JS.consent);
    }
    await sleep(1500);
    const player = await driver.wait(until.elementLocated(By.css("#movie_player")), 15_000);
    await driver.executeScript("document.querySelector('video.html5-main-video').currentTime=60");
    await driver.executeScript(JS.play);
    await sleep(3000);
    r.state = await driver.executeScript(JS.state);
    await driver.actions().move({ origin: player, x: 10, y: 10 }).perform();
    await driver.actions().move({ origin: player, x: 20, y: 20 }).perform();
    await sleep(500);
    r.stickers = await driver.executeScript(JS.stickers);
    writeFileSync(join(OUT, "firefox-1-stickers.png"), await driver.takeScreenshot(), "base64");
    r.keep = await driver.executeScript(JS.click, "Keep");
    await sleep(4000);
    r.keepToast = await driver.executeScript(JS.toast);
    await driver.actions().move({ origin: player, x: 30, y: 30 }).perform();
    await sleep(300);
    await driver.executeScript(JS.click, "GIF");
    await sleep(800);
    r.strip = await driver.executeScript(JS.strip);
    writeFileSync(join(OUT, "firefox-2-strip.png"), await driver.takeScreenshot(), "base64");
    const before = await driver.getAllWindowHandles();
    await driver.actions().sendKeys(Key.ENTER).perform();
    await sleep(2500);
    writeFileSync(join(OUT, "firefox-3-taking.png"), await driver.takeScreenshot(), "base64");
    let handles = before;
    for (let i = 0; i < 60 && handles.length === before.length; i++) {
      await sleep(500);
      handles = await driver.getAllWindowHandles();
    }
    r.pageAfter = await driver.executeScript(JS.state);
    const makerHandle = handles.find((h) => !before.includes(h));
    if (!makerHandle) throw new Error("no maker tab opened");
    await driver.switchTo().window(makerHandle);
    await driver.wait(async () => / · Make$/.test(await driver.getTitle()), 40_000);
    r.makerTitle = await driver.getTitle();
    r.makerEst = await driver.findElement(By.css(".est")).getText().catch(() => "?");
    writeFileSync(join(OUT, "firefox-4-maker.png"), await driver.takeScreenshot(), "base64");
    const keep = await driver.findElement(By.xpath("//button[starts-with(normalize-space(.),'Keep')]"));
    await keep.click();
    await driver.wait(until.elementLocated(By.css(".kept-banner")), 90_000);
    r.library = await driver.executeAsyncScript(`const done=arguments[arguments.length-1];(()=>{${LIBRARY}})().then(done)`);
  } catch (e) {
    r.failed = String(e);
  } finally {
    await driver.quit().catch(() => undefined);
  }
  report.firefox = r;
}

if (!which || which === "chrome") await chrome();
if (!which || which === "firefox") await firefox();
console.log(JSON.stringify(report, null, 1));
