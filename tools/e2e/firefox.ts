/**
 * The layout and keyboard checks of lists.ts and enter.ts, run in the real
 * Firefox (/Applications/Firefox.app, or $FIREFOX) instead of Chromium, so a
 * Firefox-only layout bug fails here and not in someone's hand.
 *
 * The extension is built for Firefox, zipped to a temporary .xpi and installed
 * as a temporary add-on in a fresh profile, under a fixed internal UUID so its
 * pages open at moz-extension://<UUID>/. The picker is shown on a page served
 * from localhost by this script; nothing reaches the network.
 *
 * geckodriver comes from Selenium Manager (bundled with selenium-webdriver),
 * which fetches it once into ~/.cache/selenium.
 *
 *   pnpm e2e:firefox            (FIREFOX_HEADLESS=0 to watch it)
 */
import { Builder, By, Key } from "selenium-webdriver";
import { Options, ServiceBuilder, type Driver } from "selenium-webdriver/firefox.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import assert from "node:assert/strict";
import { zipSync } from "fflate";
import { encodeLink } from "../../apps/extension/lib/device-link";
import { builtExtension } from "../ext-dir";

const started = Date.now();
const root = resolve(import.meta.dirname, "../..");
const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("firefox");
const FIREFOX = process.env.FIREFOX ?? "/Applications/Firefox.app/Contents/MacOS/firefox";
const UUID = "5d1c3a8e-0b7f-4c2a-9e61-6f4a2b8d0c17";
const base = `moz-extension://${UUID}`;
const COUNT = 36;
const BUCKET = {
  enabled: true, preset: "r2" as const, endpoint: "https://nowhere.invalid", region: "auto", bucket: "memes", prefix: "gonnakeepthis/",
  accessKeyId: "a", secretAccessKey: "b", autoSyncMinutes: 0, pathStyle: true, encrypt: true, masterKey: "k",
};

if (!process.argv.includes("--no-build")) {
  execFileSync("pnpm", ["--filter", "@gonnakeepthis/extension", "build:firefox"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
}
const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
const geckoId: string = manifest.browser_specific_settings.gecko.id;

// The add-on as an .xpi: the build folder, zipped.
const scratch = mkdtempSync(join(tmpdir(), "gonnakeepthis-firefox-"));
const xpi = join(scratch, "gonnakeepthis.xpi");
const files: Record<string, Uint8Array> = {};
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files[relative(extensionDir, path)] = readFileSync(path);
  }
};
walk(extensionDir);
writeFileSync(xpi, zipSync(files));

// A page the picker can open on: a reply box, served from localhost.
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>reply</title><body style="padding:40px"><textarea id="box" rows="4" cols="60"></textarea></body>`);
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
const PAGE = `http://localhost:${(server.address() as AddressInfo).port}/comments/lists/`;

const options = new Options()
  .setBinary(FIREFOX)
  .setPreference("extensions.webextensions.uuids", JSON.stringify({ [geckoId]: UUID }))
  // The localhost permission below is granted without a doorhanger.
  .setPreference("extensions.webextOptionalPermissionPrompts", false)
  .windowSize({ width: 1200, height: 900 });
// A second Firefox beside the one already open, never handing off to it.
options.addArguments("-no-remote", "-new-instance");
if (process.env.FIREFOX_HEADLESS !== "0") options.addArguments("-headless");
// Extension pages count as privileged to Marionette: without system access it refuses to open or script them.
const service = new ServiceBuilder().addArguments("--allow-system-access");
const driver = (await new Builder().forBrowser("firefox").setFirefoxOptions(options).setFirefoxService(service).build()) as Driver;

// Never leave a Firefox behind: whatever ends this run (done, failure, a hang, Ctrl+C, a closed
// terminal), our own Firefox and geckodriver go with it. Only those two: the Firefox's pid comes
// from its session, geckodriver is this process's child. The user's own Firefox is never touched.
const caps = await driver.getCapabilities();
const firefoxPid = Number(caps.get("moz:processID")) || undefined;
/** The profile Selenium made for this Firefox: every process of ours, content processes too, names it. */
const profile = String(caps.get("moz:profile") ?? "");
const childrenOf = (pid: number): number[] => {
  try {
    return execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
};
/**
 * Our geckodriver and Firefox and every process under them, walked while they are alive (a SIGKILL of the
 * parent alone once left its content processes running), and any Firefox started on our own throwaway
 * profile (a random rust_mozprofile folder, so never the person's own Firefox).
 */
const ownPids = () => {
  const seen = new Set<number>();
  const walk = (pid: number) => {
    for (const child of childrenOf(pid)) if (!seen.has(child)) (seen.add(child), walk(child));
  };
  walk(process.pid);
  if (firefoxPid) (seen.add(firefoxPid), walk(firefoxPid));
  if (profile.includes("rust_mozprofile") || profile.includes(tmpdir())) {
    try {
      for (const pid of execFileSync("pgrep", ["-f", profile], { encoding: "utf8" }).split(/\s+/).filter(Boolean).map(Number)) if (pid !== process.pid) seen.add(pid);
    } catch {
      // None.
    }
  }
  return [...seen];
};
let cleanedUp = false;
const killOwn = (also: readonly number[] = []) => {
  for (const pid of new Set([...also, ...ownPids()])) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
};
async function cleanUp() {
  if (cleanedUp) return;
  cleanedUp = true;
  // Walked while the tree is alive: once Firefox quits, its content processes no longer hang under it
  // (and their command lines need not name the profile), so a walk afterwards can miss one.
  const living = ownPids();
  await Promise.race([driver.quit().catch(() => undefined), new Promise((ok) => setTimeout(ok, 5000))]);
  killOwn(living);
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => void cleanUp().finally(() => process.exit(130)));
}
process.once("exit", () => {
  if (!cleanedUp) killOwn();
});
// A run takes about 10 s; one stuck for two minutes is hung.
const deadline = setTimeout(() => {
  console.error("Firefox checks hung for 2 minutes; closing their Firefox.");
  void cleanUp().finally(() => process.exit(1));
}, 120_000);
deadline.unref();

type Rect = { x: number; y: number; w: number; h: number };

/** Fails when two tiles overlap, or (square) a tile is much shorter than wide. */
function checkTiles(where: string, rects: Rect[], square: boolean) {
  assert.ok(rects.length >= 8, `${where}: only ${rects.length} tiles to check`);
  for (const [i, a] of rects.entries()) {
    if (square) assert.ok(a.h >= a.w * 0.9, `${where}: tile ${i} is squashed (${a.w.toFixed(0)}×${a.h.toFixed(0)})`);
    for (const b of rects.slice(i + 1)) {
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(overlapX <= 2 || overlapY <= 2, `${where}: tiles overlap (${JSON.stringify(a)} and ${JSON.stringify(b)})`);
    }
  }
}
const rectsOf = (selector: string) =>
  driver.executeScript<Rect[]>(`return [...document.querySelectorAll(arguments[0])].map((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });`, selector);
/** Polls until the check returns something truthy. */
async function until<T>(what: string, check: () => Promise<T>, timeout = 15_000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((ok) => setTimeout(ok, 150));
  }
}
const count = (selector: string) => driver.executeScript<number>("return document.querySelectorAll(arguments[0]).length", selector);
/** Runs async code in the current extension page, where `browser` is the WebExtension API. */
const inExtension = <T>(code: string, ...args: unknown[]) =>
  driver.executeAsyncScript<T>(`const done = arguments[arguments.length - 1];
    const __name = (f) => f; // tsx names functions it compiles; seed's source carries the calls
    (async (...args) => { ${code} })(...arguments).then(done, (e) => done({ error: String(e) }));`, ...args);
/** Waits for the page's entrance animations (the endless ones aside) to end. */
const settled = () =>
  until("animations to end", () => driver.executeScript<boolean>(
    "return document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)",
  ), 5000);
const shot = async (name: string) => {
  writeFileSync(join(out, `firefox-${name}.png`), await driver.takeScreenshot(), "base64");
};
const passed: string[] = [];
const pass = (line: string) => {
  passed.push(line);
  console.log(`ok  ${line}`);
};

let failed = false;
try {
  await driver.installAddon(xpi, true);
  // A fresh window: the one Firefox starts with sometimes reports itself hidden in headless mode,
  // and a hidden page never runs its entrance animations, so its cards stay transparent.
  const first = await driver.getWindowHandle();
  await driver.switchTo().newWindow("window");
  const main = await driver.getWindowHandle();
  await driver.switchTo().window(first);
  await driver.close();
  await driver.switchTo().window(main);
  await driver.manage().window().setRect({ width: 1200, height: 900 });
  await driver.get(`${base}/library.html`);
  await until("the library page", async () => (await driver.executeScript("return typeof browser")) === "object");
  assert.equal(await driver.executeScript("return document.visibilityState"), "visible", "the library page is hidden, so it would not animate");

  // 36 pictures, straight into the library's database.
  const seeded = await inExtension<{ error?: string } | undefined>(`return await (${seed.toString()})(args[0]);`, COUNT);
  assert.ok(!seeded?.error, `seeding failed: ${seeded?.error}`);
  await driver.navigate().refresh();
  await until("12 library cards", async () => (await count(".grid .card")) >= 12, 20_000);
  await settled();
  const cards = await rectsOf(".grid .card");
  checkTiles("library", cards, false);
  await shot("library");
  pass(`library: ${cards.length} cards, none overlapping`);

  // A temporary add-on: the banner shows, fits the page, and "Not now" holds after a reload.
  const banner = await until("the temporary add-on banner", () => driver.findElement(By.css('[data-testid="temporary-install"]')));
  const fits = await driver.executeScript<{ banner: number; text: number; page: number }>(
    `const b = document.querySelector('[data-testid="temporary-install"]'); const p = b.querySelector("p");
     return { banner: b.getBoundingClientRect().right, text: p.scrollWidth - p.clientWidth, page: document.documentElement.clientWidth };`,
  );
  assert.ok(fits.banner <= fits.page + 1 && fits.text <= 1, `temporary banner runs off the page: ${JSON.stringify(fits)}`);
  await banner.findElement(By.xpath('.//button[normalize-space()="Not now"]')).click();
  await driver.navigate().refresh();
  await until("12 library cards again", async () => (await count(".grid .card")) >= 12, 20_000);
  await new Promise((ok) => setTimeout(ok, 800));
  assert.equal(await count('[data-testid="temporary-install"]'), 0, "the temporary banner came back after Not now");
  pass("temporary banner: wraps, and Not now holds after a reload");

  // The command bar's pictures. Layout boxes, not screen boxes: the bar is tilted like a sticker.
  await driver.findElement(By.css("body")).sendKeys(Key.chord(process.platform === "darwin" ? Key.META : Key.CONTROL, "k"));
  const input = await until("the command bar", () => driver.findElement(By.css('[role="dialog"][aria-label="Commands and search"] input')));
  await input.sendKeys("pic");
  await until("3 picture rows", async () => (await count(".command-row.picture")) >= 3);
  await settled();
  const rows = await driver.executeScript<Rect[]>(
    `return [...document.querySelectorAll(".command-row")].map((e) => ({ x: 0, y: e.offsetTop, w: 1, h: e.offsetHeight }));`,
  );
  for (const [i, a] of rows.entries()) {
    assert.ok(a.h > 0, `command bar: row ${i} has no height`);
    for (const b of rows.slice(i + 1)) assert.ok(Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) <= 1, "command bar: rows overlap");
  }
  await shot("command-bar");
  pass(`command bar: ${rows.length} rows, none overlapping`);
  await input.sendKeys(Key.ESCAPE);

  // The toolbar popup and the sidebar, at their real sizes: each in a frame of that size,
  // as Firefox shows them (a window cannot be made this narrow).
  for (const [name, width, height] of [["popup", 400, 600], ["sidepanel", 360, 800]] as const) {
    await driver.get(`${base}/welcome.html`);
    await driver.executeScript(`document.open();
      document.write('<!doctype html><body style="margin:0"><iframe id="frame" style="border:0;width:${width}px;height:${height}px" src="${name}.html"></iframe>');
      document.close();`);
    await driver.switchTo().frame(await driver.findElement(By.id("frame")));
    await until(`12 ${name} tiles`, async () => (await count(".finder-grid .tile")) >= 12);
    const tiles = await rectsOf(".finder-grid .tile");
    // Nothing runs past the side: no scrollbar of the page's own, the search row whole (scrollbars shown, as on many Macs).
    const wide = await driver.executeScript<number>("return document.documentElement.scrollWidth - document.documentElement.clientWidth");
    assert.ok(wide <= 0, `${name}: the page is ${wide}px wider than its window`);
    await driver.switchTo().defaultContent();
    await shot(name);
    checkTiles(name, tiles, true);
    pass(`${name}: ${tiles.length} square tiles, none overlapping`);
  }

  await checkPicker();
  await checkEnter();
  await checkControlCenter();
} catch (error) {
  failed = true;
  console.error(error);
  await shot("failure").catch(() => {});
} finally {
  await cleanUp();
}
console.log(`${failed ? "FAILED" : "passed"} in ${((Date.now() - started) / 1000).toFixed(1)} s (${passed.length} surfaces passed; screenshots in tools/e2e/out/firefox-*.png)`);
process.exit(failed ? 1 : 0);

/**
 * The on-page picker, in its closed shadow root, under a reply box. Firefox
 * (MV2) injects with tabs.executeScript, which needs the page's origin; the
 * extension lists localhost as optional, and the grant needs a real click.
 */
async function checkPicker() {
  await driver.get(`${base}/options.html`);
  await driver.executeScript(`const b = document.createElement("button");
    b.id = "e2e-grant"; b.textContent = "grant"; b.style = "position:fixed;top:0;left:0;z-index:99999";
    b.onclick = () => browser.permissions.request({ origins: ["http://localhost/*"] }).then((ok) => (b.dataset.granted = ok));
    document.body.append(b);`);
  await driver.findElement(By.id("e2e-grant")).click();
  const granted = await until("the localhost grant", () => driver.findElement(By.id("e2e-grant")).getAttribute("data-granted"));
  assert.equal(granted, "true", "localhost access was not granted");

  const control = await driver.getWindowHandle();
  await driver.switchTo().newWindow("window");
  const pageWindow = await driver.getWindowHandle();
  await driver.manage().window().setRect({ width: 1200, height: 900 });
  await driver.get(PAGE);
  await driver.findElement(By.id("box")).click();

  // From an extension page in another window, so the reply page stays its window's active tab.
  await driver.switchTo().window(control);
  const injected = await inExtension<{ error?: string } | true>(`
    const [tab] = await browser.tabs.query({ url: "http://localhost/comments/lists/*" });
    await browser.tabs.executeScript(tab.id, { file: "/content-scripts/picker.js" });
    return true;`);
  assert.equal(injected, true, `picker injection failed: ${JSON.stringify(injected)}`);
  const readTiles = async () => {
    const json = await inExtension<string>(`
      const [tab] = await browser.tabs.query({ url: "http://localhost/comments/lists/*" });
      const [result] = await browser.tabs.executeScript(tab.id, { code: ${JSON.stringify(`(() => {
        const host = document.querySelector("gonnakeepthis-picker");
        const shadow = host && host.openOrClosedShadowRoot;
        return JSON.stringify([...(shadow ? shadow.querySelectorAll(".tile") : [])].map((e) => {
          const r = e.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        }));
      })()`)} });
      return result;`);
    return JSON.parse(json) as Rect[];
  };
  await until("12 picker tiles", async () => (await readTiles()).length >= 12);
  await new Promise((ok) => setTimeout(ok, 400)); // past the panel's opening animation
  await driver.switchTo().window(pageWindow);
  await shot("picker");
  await driver.switchTo().window(control);
  const tiles = await readTiles();
  checkTiles("picker", tiles, true);
  pass(`picker: ${tiles.length} square tiles, none overlapping`);
  // Section titles and the loading line keep their height: Firefox once squeezed a title's row to nothing.
  const lines = JSON.parse(
    await inExtension<string>(`
      const [tab] = await browser.tabs.query({ url: "http://localhost/comments/lists/*" });
      const [result] = await browser.tabs.executeScript(tab.id, { code: ${JSON.stringify(`(() => {
        const shadow = document.querySelector("gonnakeepthis-picker").openOrClosedShadowRoot;
        return JSON.stringify([...shadow.querySelectorAll(".sep, .loading:not([hidden])")].map((e) => ({ text: e.textContent, h: e.getBoundingClientRect().height })));
      })()`)} });
      return result;`),
  ) as Array<{ text: string; h: number }>;
  assert.ok(lines.some((l) => l.text && l.text !== "loading more…"), "picker: the seeded library shows section titles");
  for (const line of lines) assert.ok(line.h >= 12, `picker: "${line.text}" is ${line.h}px high`);
  pass(`picker: ${lines.length} title and loading lines keep their height`);
  await driver.switchTo().window(pageWindow);
  await driver.close();
  await driver.switchTo().window(control);
}

/**
 * Enter does what the primary button does, a sheet's first field has focus
 * when it opens, and Esc closes it. The bucket is never reached: the failure
 * message proves the action ran.
 */
async function checkEnter() {
  const focusedLabel = () => driver.executeScript<string>("return document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName");
  // The Sync sheet holds both link flows, each a region named by its step.
  const sheet = (step: string) => By.css(`[role="dialog"][aria-label="Sync"] section[aria-label="${step}"]`);

  // Link another device: the passphrase has focus; Enter makes the code (here: fails to reach the bucket).
  await driver.get(`${base}/options.html`);
  await inExtension(`await browser.storage.local.set({ "gonnakeepthis:remote-storage": args[0] })`, BUCKET);
  await driver.get(`${base}/options.html#link-browser`);
  const maker = await until("Link another device", () => driver.findElement(sheet("Link another device")));
  assert.equal(await until("a focused passphrase", async () => (await focusedLabel()) === "Passphrase" && "Passphrase", 3000), "Passphrase");
  await driver.switchTo().activeElement().then((e) => e.sendKeys("wrong passphrase", Key.ENTER));
  await until("an error under Make a link code", () => maker.findElement(By.css(".error")));
  pass("options, Link another device: passphrase focused, Enter ran Make a link code");

  // Link this device with a pasted code: the phrase has focus; Enter links (here: wrong phrase).
  await inExtension(`await browser.storage.local.remove("gonnakeepthis:remote-storage")`);
  const code = await encodeLink({ ...BUCKET, encrypt: false, from: "Firefox on Mac" }, "right words here");
  await driver.get(`${base}/options.html#join-sync?code=${encodeURIComponent(code)}`);
  // A fresh page, as from a pasted link (the Sync sheet is open from the step before).
  await driver.navigate().refresh();
  const join = await until("Link this device", () => driver.findElement(sheet("Link this device")));
  assert.equal(await until("a focused phrase", async () => (await focusedLabel()) === "Phrase" && "Phrase", 3000), "Phrase");
  await driver.switchTo().activeElement().then((e) => e.sendKeys("not the words", Key.ENTER));
  await until("the wrong-phrase message", async () => (await join.getText()).includes("That phrase does not open this code"));
  pass("options, Link this device: phrase focused, Enter ran Link this device");
  await driver.switchTo().activeElement().then((e) => e.sendKeys(Key.ESCAPE));
  await until("the sheet to close", async () => (await driver.findElements(sheet("Link this device"))).length === 0, 5000);
  pass("options: Esc closed the sheet");

  // A Settings section: Enter in the Sync form saves.
  await driver.get(`${base}/options.html#sync-settings`);
  const section = await until("the Sync section", () => driver.findElement(By.css("section#sync")));
  await section.findElement(By.css("details.by-hand summary")).click();
  const bucket = await section.findElement(By.xpath(`.//label[contains(@class,"field")][span[normalize-space()="Bucket"]]//input`));
  await bucket.clear();
  await bucket.sendKeys("memes", Key.ENTER);
  await until("a status after Apply", () => section.findElement(By.css(".status")), 10_000);
  pass("options, Sync: Enter in a field ran Apply");
}

/** The Control Center: its rows (fewer while features are parked), each opening its sheet; Esc closes it. */
async function checkControlCenter() {
  // Rows a build's extras add may hide on a fresh device. Sites stays with Bluesky parked:
  // it still lists the other sites with Keep buttons (the same rule as tools/e2e/control-center.ts).
  const expected = ["Keeping", "Folder", "Sync", "Buttons", "Picker", "Sites", "AI", "Look", "Help"];
  await driver.get(`${base}/options.html`);
  await until("every row with its line", async () => {
    const rows = await driver.findElements(By.css(".cc-row:not(.is-loading)"));
    return rows.length === expected.length || undefined;
  });
  const titles = await driver.executeScript<string[]>("return [...document.querySelectorAll('.cc-row .gk-row-title')].map((t) => t.textContent)");
  assert.deepEqual(titles, expected);
  await shot("control-center");
  for (const row of ["folder", "sync", "ai", "lab"]) {
    await driver.findElement(By.css(`.cc-row[data-row="${row}"] .gk-row-open`)).click();
    await until(`the ${row} sheet`, () => driver.findElement(By.css(`[role="dialog"] [data-sheet="${row}"] > *`)));
    await driver.switchTo().activeElement().then((e) => e.sendKeys(Key.ESCAPE));
    await until(`the ${row} sheet to close`, async () => (await driver.findElements(By.css('[role="dialog"]'))).length === 0 || undefined, 5000);
  }
  pass("options: Control Center rows open their sheets, Esc closes them");
}

/** Runs in the library page: n plain pictures, each a different colour, titled "pic N". */
async function seed(n: number) {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const canvas = new OffscreenCanvas(320, 240 + (i % 3) * 40);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 60px sans-serif";
    ctx.fillText(String(i), 40, 120);
    const file = await canvas.convertToBlob({ type: "image/png" });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 6e4).toISOString();
    const capture = {
      schemaVersion: 1,
      id: `list-${i}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: "image/png", byteSize: file.size, width: canvas.width, height: canvas.height, animated: false },
      source: { site: "reddit", permalink: `https://www.reddit.com/r/e2e/comments/${i}/pic/`, originalMediaUrl: `https://i.redd.it/list-${i}.png`, community: "e2e", nsfw: false },
      context: { postTitle: `pic ${i}`, replies: [] },
      user: { tags: ["list"], favourite: false },
      // A few were sent before, so the pickers show their sections (Recent, then the rest) with titles.
      usage: i % 12 === 5 ? { count: 2, lastUsedAt: at, recent: [{ at }] } : { count: 0 },
    };
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      tx.objectStore("captures").put(capture);
      tx.objectStore("files").put({ contentHash, file });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  }
  db.close();
}
