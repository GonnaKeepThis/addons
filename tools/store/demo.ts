/**
 * The store listing, made in one run: a fifteen-second film of keep, find,
 * send, the five store screenshots (the first three are frames of the film,
 * so stills and film never disagree) and the two Chrome promo tiles.
 *
 *   GONNAKEEPTHIS_STORE=1 GONNAKEEPTHIS_OPEN_ROOTS=1 pnpm build && pnpm store:screenshots   # stills + tiles
 *   GONNAKEEPTHIS_STORE=1 GONNAKEEPTHIS_OPEN_ROOTS=1 pnpm build && pnpm store:demo          # the same, plus the film (needs ffmpeg)
 *
 * GONNAKEEPTHIS_OPEN_ROOTS=1: the Keep button and the toast stay reachable from the page, so this
 * script can press and read them (a store build closes them, lib/page-root.ts). They look the same.
 *
 * The extension is the production Chrome build doing the real thing, headless.
 * Every page it runs on is made up and served here (no network), every
 * picture is drawn in tools/store/pictures.ts, every name is invented. The
 * thread page is served under a reddit.com address so the real Keep button
 * comes up, but it carries no site's look. A headless browser has no pointer
 * and no keyboard on screen, so both are drawn into the page.
 *
 * Why a film and stills, not a GIF: Firefox Add-ons refuses animated images
 * and has no video slot; Chrome shows stills plus one YouTube link. The film
 * goes to YouTube (Chrome's first slot) and, as a looping GIF, to the homepage.
 *
 * Output: store/screenshots/{1-keep,2-find,3-send,4-library,5-yours}.png
 * (1280x800), store/assets/promo-*.png, and with --film store/film/demo.mp4
 * (1280x800, for YouTube) and store/film/demo.gif (800x500, loops).
 * GONNAKEEPTHIS_SHOTS=<dir> writes everything there instead.
 */
import { MemoryStorage } from "../../packages/core/src/testing";
import { exportLibrary } from "../../packages/library/src/portable";
import { seedLibrary } from "../../packages/library/src/seed";
import { HERO, LIBRARY, drawPicture, prepareCanvas, type PictureSpec } from "./pictures";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type CDPSession, type Page } from "playwright";
import { moment } from "../../apps/extension/ui/copy";
import { builtExtension } from "../ext-dir";

const FILM = process.argv.includes("--film");
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const built = builtExtension("chrome");
const shots = process.env.GONNAKEEPTHIS_SHOTS ?? join(root, "store/screenshots");
const assets = process.env.GONNAKEEPTHIS_SHOTS ?? join(root, "store/assets");
const filmDir = process.env.GONNAKEEPTHIS_SHOTS ?? join(root, "store/film");
if (!existsSync(join(built, "manifest.json"))) {
  console.error("No Chrome build. Run GONNAKEEPTHIS_STORE=1 GONNAKEEPTHIS_OPEN_ROOTS=1 pnpm build first.");
  process.exit(1);
}
if (FILM) {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  } catch {
    console.error("The film needs ffmpeg (brew install ffmpeg).");
    process.exit(1);
  }
}
for (const dir of [shots, assets, ...(FILM ? [filmDir] : [])]) await mkdir(dir, { recursive: true });

// The chat page needs a host the build can reach; the store build asks for
// other sites only on first use, which a script cannot click through.
const extensionDir = mkdtempSync(join(tmpdir(), "gkt-demo-ext-"));
cpSync(built, extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions = [...(manifest.host_permissions ?? []), "https://chat.example.test/*"];
// Folder asks for downloads when switched on; granted here, as the person would.
manifest.permissions = [...manifest.permissions, ...(manifest.optional_permissions ?? []).filter((x: string) => x.startsWith("downloads"))];
writeFileSync(manifestPath, JSON.stringify(manifest));

const font = (prefix: string) => {
  const name = readdirSync(join(built, "assets")).find((f) => f.startsWith(prefix) && f.endsWith(".woff2"));
  if (!name) throw new Error(`No ${prefix} font in the build.`);
  return readFileSync(join(built, "assets", name));
};
const FONTS = { serif: font("newsreader-latin-wght"), mono: font("ibm-plex-mono-latin-400"), anton: font("anton-latin-400") };
const LOGO = `data:image/svg+xml;base64,${readFileSync(join(root, "apps/extension/ui/logo.svg")).toString("base64")}`;
const W = 1280;
const H = 800;
/** The paper band with the headline, over the top of every store shot. */
const BAND = 150;
const NOW = Date.parse("2026-11-20T18:00:00Z");

const THREAD = "https://www.reddit.com/r/devops/comments/demo01/friday_deploy_yes_or_no/";
const HERO_URL = "https://i.redd.it/demo-ship-it.gif";
const CHAT = "https://chat.example.test/release-train";
/** Where an extension page's shot gets its band (the band is drawn into web pages only). */
const FRAME = "https://shots.example.test/frame";
let frameBody = "";

/** The headlines; the store pages show nothing else above the picture. */
const SAY = {
  keep: ["Keep the good ones.", "One click on Reddit keeps the original file, GIFs and videos too."],
  find: ["Find it mid-sentence.", "Alt+Shift+K in any reply box. Type what you mean, press Enter."],
  send: ["Send it. It still moves.", "It goes in as the GIF, not a screenshot of it."],
  library: ["Everything you kept, findable.", "Search by the words in the picture, its tags, or the post it came from."],
  yours: ["Yours, on your computer.", "No account needed. A copy in a folder on your disk, sync through your own storage if you want it."],
} as const;

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gkt-demo-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  colorScheme: "light",
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
// tsx keeps function names with a __name helper that page.evaluate code lacks.
await context.addInitScript("globalThis.__name = (f) => f;");
await context.addInitScript(overlayScript());
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const extensionId = new URL(worker.url()).host;
const extUrl = (path: string) => `chrome-extension://${extensionId}/${path}`;
await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { set(o: object): Promise<void> } } } }).chrome.storage.local.set({ look: "day" }));

// ---- pictures and library ------------------------------------------------

const canvas = await context.newPage();
await prepareCanvas(canvas, FONTS.anton);
const files = new Map<PictureSpec, Blob>();
for (const spec of [HERO, ...LIBRARY]) files.set(spec, await drawPicture(canvas, spec));
const heroBytes = Buffer.from(await files.get(HERO)!.arrayBuffer());

const storage = new MemoryStorage();
await seedLibrary(storage, async (spec) => files.get(spec as PictureSpec)!, LIBRARY, NOW);
const { zip } = await exportLibrary(storage, new Date(NOW));
const library = await context.newPage();
await library.goto(extUrl("library.html"));
await importByDrop(library, new Uint8Array(await zip.arrayBuffer()), LIBRARY.length);

await context.route("**/*", (route) => {
  const url = route.request().url();
  if (url.startsWith("chrome-extension://") || url.startsWith("blob:") || url.startsWith("data:")) return route.continue();
  if (url === THREAD) return route.fulfill({ contentType: "text/html", body: threadPage() });
  if (url === CHAT) return route.fulfill({ contentType: "text/html", body: chatPage() });
  if (url === FRAME) return route.fulfill({ contentType: "text/html", body: frameBody });
  if (/^https:\/\/(i|preview|external-preview)\.redd\.it\//.test(url)) return route.fulfill({ contentType: "image/gif", body: heroBytes });
  return route.fulfill({ status: 404, body: "" });
});

// ---- the film --------------------------------------------------------------

const page = await context.newPage();
await page.bringToFront();
const film = FILM ? await startRecording(page) : undefined;
const kept = moment("kept", "day");

// 1. Keep. The pointer finds the GIF in a reply, the Keep sticker comes up, click.
await page.goto(THREAD);
await say(page, "keep");
await page.mouse.move(1080, 720);
await page.locator("#hero").waitFor();
await page.evaluate(() => (document.getElementById("hero") as HTMLImageElement).decode());
await pause(400);
const hero = await page.locator("#hero").boundingBox();
if (!hero) throw new Error("The GIF on the thread page is not on screen.");
await glide(page, hero.x + hero.width * 0.55, hero.y + hero.height * 0.5, 750);
const keep = page.locator("gonnakeepthis-save button.keep");
await keep.waitFor({ state: "visible", timeout: 5000 });
await pause(500);
const keepBox = await keep.boundingBox();
if (!keepBox) throw new Error("The Keep sticker did not come up.");
await glide(page, keepBox.x + keepBox.width / 2, keepBox.y + keepBox.height / 2, 450);
await pause(250);
await page.mouse.down();
await page.mouse.up();
await page.waitForFunction(
  (k) => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === k,
  kept,
  { timeout: 10_000 },
);
await pause(800);
await page.screenshot({ path: join(shots, "1-keep.png") });
await pause(700);

// 2. Find. In a chat, mid-reply: the shortcut, a word, the one just kept.
await page.goto(CHAT);
await say(page, "find");
await page.mouse.move(1180, 760);
await page.locator("#box").click();
await pause(250);
await page.keyboard.type("merged it at 16:50, so ", { delay: 40 });
await pause(200);
await showKeys(page, "Alt+Shift+K");
await worker.evaluate(async (target) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chrome = (globalThis as any).chrome;
  const [tab] = await chrome.tabs.query({ url: target });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
}, CHAT);
await page.waitForFunction(() => document.querySelector("gonnakeepthis-picker") !== null, undefined, { timeout: 5000 });
await pause(450);
await page.keyboard.type("friday", { delay: 110 });
await pause(900);
await page.screenshot({ path: join(shots, "2-find.png") });
await pause(250);

// 3. Send. Enter puts the GIF in the draft, Enter again sends it.
await showKeys(page, "Enter");
await page.keyboard.press("Enter");
await page.locator("form .draft img").waitFor({ timeout: 8000 });
await pause(600);
await showKeys(page, "Enter");
await page.locator("#box").press("Enter");
await page.locator(".msg.me img").waitFor({ timeout: 3000 });
await say(page, "send");
await pause(1300);
await page.screenshot({ path: join(shots, "3-send.png") });
await pause(1300);

// 4. End card.
await page.evaluate(() => (window as unknown as { __demo: { end(): void } }).__demo.end());
await pause(2200);
const frames = film ? await film.stop() : [];
await page.close();

// ---- the other two screenshots ---------------------------------------------

await library.setViewportSize({ width: W, height: H - BAND });
await library.reload();
await library.waitForFunction((n) => document.querySelectorAll(".card img").length >= n, LIBRARY.length + 1, { timeout: 30_000 });
await library.addStyleTag({ content: ".gk-toasts{display:none!important}" });
await settle(library);
await library.locator(".card").first().hover();
await settle(library);
await framed("4-library.png", "library", await library.screenshot());

// The Control Center with Folder open: where "on your computer" is a switch.
const welcome = await context.newPage();
await welcome.setViewportSize({ width: W, height: H - BAND });
await welcome.goto(extUrl("options.html#folder"));
await settle(welcome);
const folderSwitch = welcome.getByRole("checkbox", { name: "Copy kept pictures into a folder" });
if (!(await folderSwitch.isChecked())) await folderSwitch.click();
await welcome.waitForFunction(() => document.querySelector<HTMLInputElement>("#folder label.check input")?.checked === true, undefined, { timeout: 5000 });
// The shot waits for the copy to finish, so it shows a folder at rest.
await welcome.waitForFunction(() => !/Copying your library/.test(document.body.innerText) && /\b\d+ pictures are in/.test(document.body.innerText), undefined, { timeout: 30_000 }).catch(async () => console.log("folder text:", (await welcome.locator("#folder").innerText()).slice(-300)));
await settle(welcome);
await framed("5-yours.png", "yours", await welcome.screenshot());

// ---- promo tiles -----------------------------------------------------------

const tilePics = await Promise.all(
  [HERO, LIBRARY[2]!, LIBRARY[0]!].map(async (s) => {
    const still = await drawPicture(canvas, { ...s, animated: false });
    return `data:image/png;base64,${Buffer.from(await still.arrayBuffer()).toString("base64")}`;
  }),
);
await tile("promo-small-440x280.png", 440, 280, `
  <div style="height:100%;display:grid;grid-template-columns:168px 1fr;align-items:center;gap:14px;padding:0 24px 0 30px">
    <div style="position:relative;height:170px">${fan(tilePics, 96)}</div>
    <div><div class="name" style="font-size:29px">GonnaKeepThis</div>
      <div class="line" style="font-size:14px;margin-top:10px">Your reactions,<br>one keystroke away.</div></div>
  </div>`);
await tile("promo-marquee-1400x560.png", 1400, 560, `
  <div style="height:100%;display:grid;grid-template-columns:1.15fr 1fr;align-items:center;padding:0 100px;gap:40px">
    <div>
      <div style="display:flex;align-items:center;gap:16px"><img src="${LOGO}" style="width:64px"><span class="name" style="font-size:40px">GonnaKeepThis</span></div>
      <div class="name" style="margin-top:30px;font-size:76px;line-height:1.02">Keep the reaction.<br>Reply with it.</div>
      <div class="line" style="margin-top:22px;font-size:22px">Alt+Shift+K in any reply box.</div>
    </div>
    <div style="position:relative;height:430px">${fan(tilePics, 250)}<span class="stamp" style="left:250px;top:24px">${kept.toUpperCase()}</span></div>
  </div>`);

// ---- cut the film ----------------------------------------------------------

if (FILM) await cut(frames);
await context.close();
console.log(`screenshots in ${shots}, promo tiles in ${assets}${FILM ? `, film in ${filmDir}` : ""}`);

// ---- helpers ---------------------------------------------------------------

function pause(ms: number) {
  return new Promise((done) => setTimeout(done, ms));
}

async function say(p: Page, key: keyof typeof SAY) {
  const [title, sub] = SAY[key];
  await p.evaluate(([t, s]) => (window as unknown as { __demo: { say(t: string, s: string): void } }).__demo.say(t, s), [title, sub] as [string, string]);
}

async function showKeys(p: Page, keys: string) {
  await p.evaluate((k) => (window as unknown as { __demo: { keys(k: string): void } }).__demo.keys(k), keys);
  await pause(450);
}

/** Moves the pointer in small steps, eased, so the drawn pointer glides. */
async function glide(p: Page, x: number, y: number, ms: number) {
  const from = await p.evaluate(() => (window as unknown as { __demo: { at: [number, number] } }).__demo.at);
  const steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    await p.mouse.move(from[0] + (x - from[0]) * e, from[1] + (y - from[1]) * e);
    await pause(ms / steps);
  }
}

async function settle(p: Page) {
  await p.waitForLoadState("networkidle").catch(() => undefined);
  await p.evaluate(() => Promise.all([...document.images].map((img) => img.decode().catch(() => undefined))));
  await pause(300);
}

/** Puts an extension page's picture under the headline band, as the film's frames have it. */
async function framed(name: string, key: keyof typeof SAY, png: Buffer) {
  const p = await context.newPage();
  await p.setViewportSize({ width: W, height: H });
  frameBody = `<!doctype html><html><head><title>shot</title></head><body style="margin:0;background:#f4efe1"><img src="data:image/png;base64,${png.toString("base64")}" style="position:absolute;left:0;top:${BAND}px;display:block"></body></html>`;
  await p.goto(FRAME);
  await say(p, key);
  await settle(p);
  await p.screenshot({ path: join(shots, name) });
  await p.close();
}

function fan(pics: string[], size: number) {
  const spots = [
    `left:0;top:${size * 0.4}px;transform:rotate(-9deg)`,
    `left:${size * 0.62}px;top:${size * 0.08}px;transform:rotate(4deg);z-index:2`,
    `left:${size * 1.2}px;top:${size * 0.52}px;transform:rotate(11deg)`,
  ];
  if (size < 150) spots.splice(0, 3, `left:0;top:${size * 0.5}px;transform:rotate(-9deg)`, `left:${size * 0.4}px;top:0;transform:rotate(5deg);z-index:2`, `left:${size * 0.55}px;top:${size * 0.62}px;transform:rotate(12deg)`);
  return pics
    .map((src, i) => `<img src="${src}" style="position:absolute;width:${size}px;border:${size > 150 ? 3 : 2}px solid #22201b;box-shadow:${size > 150 ? 8 : 4}px ${size > 150 ? 8 : 4}px 0 #22201b;${spots[i]}">`)
    .join("");
}

async function tile(name: string, width: number, height: number, body: string) {
  const p = await context.newPage();
  await p.setViewportSize({ width, height });
  await p.setContent(`<!doctype html><html><head><style>
    @font-face{font-family:GKSerif;src:url(data:font/woff2;base64,${FONTS.serif.toString("base64")}) format("woff2");font-weight:200 800}
    @font-face{font-family:GKMono;src:url(data:font/woff2;base64,${FONTS.mono.toString("base64")}) format("woff2")}
    *{box-sizing:border-box}
    body{margin:0;overflow:hidden;background:#f4efe1;color:#22201b;font-family:GKSerif,Georgia,serif}
    .name{font-weight:600;letter-spacing:-.01em;line-height:1}
    .line{font-family:GKMono,monospace;color:#4f493a}
    .stamp{position:absolute;z-index:3;font:600 30px GKMono,monospace;color:#b3261e;border:4px solid #b3261e;padding:4px 14px;transform:rotate(-7deg);letter-spacing:.06em;background:#f4efe1cc}
  </style></head><body style="width:${width}px;height:${height}px">${body}</body></html>`);
  await p.evaluate(() => document.fonts.ready);
  await settle(p);
  await p.screenshot({ path: join(assets, name) });
  await p.close();
}

/**
 * Drops the zip on the library, the way a person would, and waits until every
 * item is stored. Dropping needs no button or label, so wording changes don't break it.
 */
async function importByDrop(p: Page, bytes: Uint8Array, count: number) {
  const base64 = Buffer.from(bytes).toString("base64");
  await p.locator("header").first().waitFor();
  await p.evaluate((b64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "demo-library.zip", { type: "application/zip" }));
    const target = document.querySelector("header")!;
    for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, base64);
  const stored = () =>
    p.evaluate(async () => {
      const db: IDBDatabase = await new Promise((ok, fail) => {
        const req = indexedDB.open("gonnakeepthis-library");
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
      const n = db.objectStoreNames.contains("thumbs")
        ? await new Promise<number>((ok) => {
            const req = db.transaction("thumbs").objectStore("thumbs").count();
            req.onsuccess = () => ok(req.result);
          })
        : 0;
      db.close();
      return n;
    });
  const end = Date.now() + 60_000;
  while ((await stored()) < count) {
    if (Date.now() > end) throw new Error(`Import stopped at ${await stored()} of ${count} items.`);
    await pause(250);
  }
}

interface Frame {
  data: string;
  at: number;
}

/** Records what the page paints, with each frame's time, at full quality. */
async function startRecording(p: Page) {
  const cdp: CDPSession = await context.newCDPSession(p);
  const list: Frame[] = [];
  cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    list.push({ data: f.data, at: f.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "png", maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  return {
    async stop() {
      await cdp.send("Page.stopScreencast");
      // The last frame stays up until the stop.
      list.push({ data: list.at(-1)!.data, at: Date.now() / 1000 });
      return list;
    },
  };
}

async function cut(list: Frame[]) {
  const dir = mkdtempSync(join(tmpdir(), "gkt-film-"));
  // Navigation paints a blank page for a moment; the film cuts straight over it.
  const lines: string[] = [];
  const start = list[0]!.at;
  for (const [i, f] of list.entries()) {
    const next = list[i + 1];
    if (!next) break;
    const file = `f${String(i).padStart(5, "0")}.png`;
    await writeFile(join(dir, file), Buffer.from(f.data, "base64"));
    lines.push(`file '${file}'`, `duration ${Math.max(0.001, next.at - f.at).toFixed(4)}`);
  }
  lines.push(lines.at(-2)!);
  await writeFile(join(dir, "list.txt"), lines.join("\n"));
  const ff = (...args: string[]) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { cwd: dir, stdio: "inherit" });
  const mp4 = join(filmDir, "demo.mp4");
  const gif = join(filmDir, "demo.gif");
  ff("-f", "concat", "-safe", "0", "-i", "list.txt", "-vf", `fps=30,scale=${W}:${H}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-movflags", "+faststart", mp4);
  ff("-i", mp4, "-vf", "fps=15,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", "-loop", "0", gif);
  await rm(dir, { recursive: true, force: true });
  console.log(`film: ${(list.at(-1)!.at - start).toFixed(1)} s, ${list.length} frames`);
}

// ---- the made-up pages -----------------------------------------------------

/**
 * Drawn into every web page of the run: the headline band, the pointer, the
 * keys being pressed, the end card. Fonts come from the extension build.
 */
function overlayScript(): string {
  const css = `
    @font-face{font-family:GKSerif;src:url(data:font/woff2;base64,${FONTS.serif.toString("base64")}) format("woff2");font-weight:200 800}
    @font-face{font-family:GKMono;src:url(data:font/woff2;base64,${FONTS.mono.toString("base64")}) format("woff2")}
    #demo-band{position:fixed;left:0;right:0;top:0;height:${BAND}px;background:#f4efe1;border-bottom:1px solid #22201b;z-index:2147483646;padding:30px 64px 0;box-sizing:border-box;color:#22201b;transition:opacity .25s}
    #demo-band b{display:block;font:600 50px/1.05 GKSerif,Georgia,serif;letter-spacing:-.01em}
    #demo-band span{display:block;margin-top:12px;font:400 19px/1.3 GKMono,monospace;color:#4f493a}
    #demo-cursor{position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px)}
    #demo-cursor.down svg{transform:scale(.86);transform-origin:4px 3px}
    #demo-keys{position:fixed;right:64px;bottom:56px;z-index:2147483647;display:flex;gap:8px;pointer-events:none;opacity:0;transition:opacity .15s}
    #demo-keys.on{opacity:1}
    #demo-keys kbd{font:600 26px GKMono,monospace;color:#22201b;background:#fffdf6;border:2px solid #22201b;border-bottom-width:6px;padding:8px 16px;border-radius:6px}
    #demo-end{position:fixed;inset:0;z-index:2147483647;background:#f4efe1;display:grid;place-items:center;text-align:center;color:#22201b;opacity:0;transition:opacity .35s}
    #demo-end.on{opacity:1}
    #demo-end img{width:120px;display:block;margin:0 auto 34px}
    #demo-end b{display:block;font:600 72px/1 GKSerif,Georgia,serif}
    #demo-end span{display:block;margin-top:22px;font:400 24px GKMono,monospace;color:#4f493a}`;
  return `(() => {
    if (!/^https?:/.test(location.protocol)) return;
    const css = ${JSON.stringify(css)};
    const at = [-100, -100];
    const api = { at };
    window.__demo = api;
    const mount = () => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
      const cursor = document.createElement("div");
      cursor.id = "demo-cursor";
      cursor.innerHTML = '<svg viewBox="0 0 28 28" width="28" height="28"><path d="M4 3l18 11-8 1.6 4.6 8.4-3.4 1.8-4.6-8.4L5 23z" fill="#fff" stroke="#17131f" stroke-width="2" stroke-linejoin="round"/></svg>';
      const keys = document.createElement("div");
      keys.id = "demo-keys";
      document.documentElement.append(cursor, keys);
      addEventListener("mousemove", (e) => { at[0] = e.clientX; at[1] = e.clientY; cursor.style.transform = "translate(" + (e.clientX - 4) + "px," + (e.clientY - 3) + "px)"; }, true);
      addEventListener("mousedown", () => cursor.classList.add("down"), true);
      addEventListener("mouseup", () => cursor.classList.remove("down"), true);
      let hide;
      api.keys = (text) => {
        keys.innerHTML = text.split("+").map((k) => "<kbd>" + k + "</kbd>").join("");
        keys.classList.add("on");
        clearTimeout(hide);
        hide = setTimeout(() => keys.classList.remove("on"), 900);
      };
      api.say = (title, sub) => {
        let band = document.getElementById("demo-band");
        if (!band) { band = document.createElement("div"); band.id = "demo-band"; document.documentElement.append(band); }
        band.innerHTML = "<b></b><span></span>";
        band.querySelector("b").textContent = title;
        band.querySelector("span").textContent = sub;
      };
      api.end = () => {
        const end = document.createElement("div");
        end.id = "demo-end";
        end.innerHTML = '<div><img src="${LOGO}" alt=""><b>GonnaKeepThis</b><span>Your reactions, one keystroke away.</span></div>';
        document.documentElement.append(end);
        requestAnimationFrame(() => requestAnimationFrame(() => end.classList.add("on")));
      };
    };
    if (document.head) mount(); else addEventListener("DOMContentLoaded", mount, { once: true });
  })();`;
}

/** A comment thread, in Reddit's markup (so the real Keep button comes up) and no one's look. */
function threadPage(): string {
  const comment = (id: string, author: string, text: string, extra = "", inner = "", parent = "", depth = 0) =>
    `<shreddit-comment thingid="t1_${id}" author="${author}" depth="${depth}" ${parent ? `parentid="t1_${parent}"` : ""} postid="t3_demo01" score="${120 - depth * 30}" permalink="/r/devops/comments/demo01/comment/${id}/">
      <div class="c"><div class="who">${author} · ${depth ? "1 h" : "2 h"}</div>
      <div id="t1_${id}-comment-rtjson-content" class="txt">${text}</div>${extra}</div>${inner}</shreddit-comment>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Friday deploy, yes or no?</title><style>
    body{margin:0;background:#eef0ec;font:17px/1.5 system-ui,sans-serif;color:#1f2420}
    main{max-width:820px;margin:0 auto;padding:${BAND + 34}px 24px 40px}
    shreddit-post,shreddit-comment{display:block}
    .post{background:#fff;border-radius:12px;padding:22px 26px;margin-bottom:16px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
    .forum{font:600 13px system-ui;color:#5d6b60;margin-bottom:6px}
    h1{font:700 26px/1.2 system-ui;margin:0}
    .c{background:#fff;border-radius:12px;padding:16px 22px;margin-bottom:10px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
    shreddit-comment shreddit-comment{margin-left:34px}
    .who{font:600 13px system-ui;color:#5d6b60;margin-bottom:4px}
    #hero{display:block;width:250px;height:250px;margin-top:10px;border-radius:8px}
  </style></head><body><main>
    <shreddit-post id="t3_demo01" post-title="Friday deploy, yes or no?" class="post"><div class="forum">the ops lounge · posted by ana_k</div><h1>Friday deploy, yes or no?</h1></shreddit-post>
    <shreddit-comment-tree>
    ${comment("c1", "mira_k", "Merged the migration at 16:50. Monitoring is green. Asking for a friend.", "",
      comment("c2", "tomasz_dev", "my answer, every single time:", `<img id="hero" src="${HERO_URL}" width="250" height="250" alt="">`, "", "c1", 1))}
    </shreddit-comment-tree>
  </main></body></html>`;
}

/** A team chat that takes a pasted picture into the draft and sends it on Enter. */
function chatPage(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>#release-train</title><style>
    body{margin:0;background:#f6f7fb;font:17px/1.45 system-ui,sans-serif;color:#1d2230}
    .app{position:fixed;inset:${BAND}px 0 0 0;display:grid;grid-template-columns:240px 1fr}
    nav{background:#2b2f45;color:#c9cde3;padding:22px 18px;font:15px system-ui}
    nav b{display:block;color:#fff;font-size:17px;margin-bottom:18px}
    nav div{padding:5px 8px;border-radius:6px}nav .on{background:#454a68;color:#fff}
    section{display:flex;flex-direction:column;min-height:0}
    .head{padding:14px 28px;border-bottom:1px solid #e1e4ee;font:600 17px system-ui;background:#fff}
    .log{flex:1;overflow:hidden;padding:18px 28px;display:flex;flex-direction:column;justify-content:flex-end;gap:12px}
    .msg{display:flex;gap:12px;align-items:flex-start}
    .av{width:38px;height:38px;border-radius:8px;flex:none;display:grid;place-items:center;color:#fff;font:700 15px system-ui}
    .msg .who{font:700 15px system-ui}.msg .who small{font-weight:400;color:#7a8094;margin-left:6px}
    .msg img{display:block;height:180px;border-radius:8px;margin-top:6px}
    form{margin:0 28px 22px;background:#fff;border:1px solid #c9cdda;border-radius:10px;padding:10px 14px}
    .draft{display:flex;gap:8px}.draft img{height:90px;border-radius:6px;margin-bottom:8px}
    #box{min-height:26px;outline:none}
    #box:empty::before{content:"Message #release-train";color:#9aa0b3}
  </style></head><body><div class="app">
    <nav><b>Platform team</b><div># general</div><div class="on"># release-train</div><div># random</div></nav>
    <section><div class="head"># release-train</div>
      <div class="log" id="log">
        <div class="msg"><div class="av" style="background:#e0738b">A</div><div><div class="who">ana<small>16:52</small></div>is anyone deploying today?</div></div>
        <div class="msg"><div class="av" style="background:#5f8f6a">M</div><div><div class="who">mira<small>16:53</small></div>it's friday. surely nobody is deploying on a friday</div></div>
      </div>
      <form onsubmit="return false"><div class="draft"></div><div id="box" contenteditable="true" role="textbox"></div></form>
    </section></div>
    <script>
      const box = document.getElementById("box"), draft = document.querySelector(".draft"), log = document.getElementById("log");
      box.addEventListener("paste", (e) => {
        const file = e.clipboardData && e.clipboardData.files[0];
        if (!file) return;
        e.preventDefault();
        const img = document.createElement("img");
        img.src = URL.createObjectURL(file);
        draft.append(img);
      });
      box.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" || e.shiftKey || !(box.textContent.trim() || draft.children.length)) return;
        e.preventDefault();
        const msg = document.createElement("div");
        msg.className = "msg me";
        msg.innerHTML = '<div class="av" style="background:#4b67c9">Y</div><div><div class="who">you<small>16:54</small></div><div class="t"></div></div>';
        msg.querySelector(".t").textContent = box.textContent.trim();
        for (const img of [...draft.children]) msg.lastElementChild.append(img);
        log.append(msg);
        box.textContent = "";
      });
    </script></body></html>`;
}
