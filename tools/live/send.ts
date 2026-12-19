/**
 * Live send check: what each site's reply box really does with a still, a
 * GIF and a video sent from the picker. Fills the release table by hand,
 * one cell at a time, in the browser that `pnpm live` opened (the logged-in
 * test profile).
 *
 *   pnpm live                     # once, in another terminal; log in to the sites there yourself
 *   pnpm live:send seed           # adds three test pictures, tagged "sendtest"
 *   pnpm live:send still|gif|video [host]
 *   pnpm live:send clean          # removes the three test pictures
 *
 * Before a send: give the extension access to the site once (press the
 * picker shortcut there by hand and close it: Chrome ignores the shortcut
 * from a script), open the chat to test and click into its reply box. The check finds the tab (the given host, else the last one
 * opened), opens the picker the way the shortcut does, types the picture's
 * tag and presses Enter. It records what the page received (file name, type,
 * size, first bytes, through a paste or drop listener in the page itself),
 * what the picker said in the console, and a screenshot before and after.
 *
 * It never presses the site's own Send. Sending, so that the receiver's side
 * can be judged, is done by hand and only into a chat that is the tester's
 * own (WhatsApp "Message yourself", Telegram Saved Messages, a Slack DM to
 * oneself, a private Discord server). On X and Reddit, nothing is posted.
 *
 * Gentle on the sites: one send per run, no loops.
 */
import { chromium, type Page } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const cdpPort = process.env.GONNAKEEPTHIS_CDP_PORT ?? "9333";
const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const [command = "", hostArg] = process.argv.slice(2);
const KINDS = ["still", "gif", "video"] as const;
type Kind = (typeof KINDS)[number];

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`).catch(() => undefined);
if (!browser) {
  console.error(`No live browser at port ${cdpPort}. Start it with pnpm live first.`);
  process.exit(1);
}
const context = browser.contexts()[0]!;
const worker = context.serviceWorkers().find((w) => w.url().startsWith("chrome-extension://"));
if (!worker) {
  console.error("The extension's worker is not running in the live browser.");
  process.exit(1);
}
const extensionId = new URL(worker.url()).host;
/** tsx names inner functions through a helper that exists only in Node; a page that runs one of ours needs it too. */
const shim = (page: Page) => page.evaluate("globalThis.__name ??= (f) => f");

const libraryPage = async (): Promise<Page> => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/library.html`);
  await page.waitForLoadState("networkidle");
  await shim(page);
  return page;
};

try {
  if (command === "seed") await seed();
  else if (command === "clean") await clean();
  else if ((KINDS as readonly string[]).includes(command)) await send(command as Kind, hostArg);
  else {
    console.error("Usage: pnpm live:send seed | still | gif | video [host] | clean");
    process.exitCode = 1;
  }
} finally {
  // Leaves the browser running: it belongs to `pnpm live`.
  await browser.close().catch(() => undefined);
}

async function seed(): Promise<void> {
  const fixtures = join(import.meta.dirname, "fixtures");
  const gif = readFileSync(join(fixtures, "moving-square.gif")).toString("base64");
  const mp4 = readFileSync(join(fixtures, "moving-square.mp4")).toString("base64");
  const page = await libraryPage();
  await page.evaluate(
    async ({ gif, mp4 }) => {
      const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const canvas = new OffscreenCanvas(320, 240);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#f2c14e";
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = "#22201b";
      ctx.font = "bold 36px sans-serif";
      ctx.fillText("send test", 70, 130);
      const png = await canvas.convertToBlob({ type: "image/png" });
      const specs = [
        { kind: "still", file: png, animated: false },
        { kind: "gif", file: new Blob([bytes(gif)], { type: "image/gif" }), animated: true },
        { kind: "video", file: new Blob([bytes(mp4)], { type: "video/mp4" }), animated: true },
      ];
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const req = indexedDB.open("gonnakeepthis-library");
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
      const at = new Date().toISOString();
      for (const s of specs) {
        const contentHash = hex(await crypto.subtle.digest("SHA-256", await s.file.arrayBuffer()));
        const capture = {
          schemaVersion: 1,
          id: `live-send-${s.kind}`,
          contentHash,
          createdAt: at,
          updatedAt: at,
          media: { mimeType: s.file.type, byteSize: s.file.size, width: 320, height: 240, animated: s.animated },
          source: { site: "reddit", permalink: `https://www.reddit.com/r/test/comments/1/sendtest_${s.kind}/`, originalMediaUrl: `https://example.com/sendtest-${s.kind}`, community: "test", nsfw: false },
          context: { postTitle: `sendtest ${s.kind}`, replies: [] },
          user: { tags: ["sendtest", `sendtest ${s.kind}`], favourite: false },
          usage: { count: 0 },
        };
        await new Promise<void>((ok, fail) => {
          const tx = db.transaction(["captures", "files"], "readwrite");
          tx.objectStore("captures").put(capture);
          tx.objectStore("files").put({ contentHash, file: s.file });
          tx.oncomplete = () => ok();
          tx.onerror = () => fail(tx.error);
        });
      }
      db.close();
    },
    { gif, mp4 },
  );
  await page.close();
  console.log("Seeded live-send-still, live-send-gif, live-send-video (tag: sendtest). Reload the library tab if it is open.");
}

async function clean(): Promise<void> {
  const page = await libraryPage();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      const captures = tx.objectStore("captures");
      for (const kind of ["still", "gif", "video"]) {
        const req = captures.get(`live-send-${kind}`);
        req.onsuccess = () => {
          const hash = (req.result as { contentHash?: string } | undefined)?.contentHash;
          if (hash) tx.objectStore("files").delete(hash);
          captures.delete(`live-send-${kind}`);
        };
      }
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
    db.close();
  });
  await page.close();
  console.log("Removed the three test pictures and their files.");
}

async function send(kind: Kind, host?: string): Promise<void> {
  const pages = context.pages().filter((p) => /^https?:/.test(p.url()) && (!host || new URL(p.url()).hostname.endsWith(host)));
  const page = pages.at(-1);
  if (!page) {
    console.error(host ? `No open tab on ${host}.` : "No open web page.");
    process.exitCode = 1;
    return;
  }
  const site = new URL(page.url()).hostname;
  const stamp = `${site}-${kind}`;
  const logs: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("GonnaKeepThis")) logs.push(m.text());
  });

  await shim(page);
  // What the page itself receives, heard in its own world before its handlers run.
  await page.evaluate(() => {
    const w = window as unknown as { __gkSent?: unknown[] };
    if (w.__gkSent) return;
    w.__gkSent = [];
    const hear = (how: string, list: FileList | undefined | null) => {
      for (const file of list ?? []) {
        void file.slice(0, 6).arrayBuffer().then((b) => w.__gkSent!.push({ how, name: file.name, type: file.type, size: file.size, head: String.fromCharCode(...new Uint8Array(b)) }));
      }
    };
    document.addEventListener("paste", (e) => hear("paste", (e as ClipboardEvent).clipboardData?.files), true);
    document.addEventListener("drop", (e) => hear("drop", (e as DragEvent).dataTransfer?.files), true);
    document.addEventListener("change", (e) => e.target instanceof HTMLInputElement && e.target.type === "file" && hear("file input", e.target.files), true);
  });

  const focused = await page.evaluate(() => {
    let el: Element | null = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${(el as HTMLElement).isContentEditable ? " (editable)" : ""}` : "nothing";
  });
  console.log(`${site}: focus is on ${focused}`);
  await page.screenshot({ path: join(out, `send-${stamp}-before.png`) });

  await worker!.evaluate("globalThis.__name ??= (f) => f");
  await worker!.evaluate(async (url) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chrome = (globalThis as any).chrome;
    const [tab] = await chrome.tabs.query({ url });
    if (!tab) throw new Error("The extension cannot see this tab: press the picker shortcut there once by hand, then Escape.");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
  }, page.url());
  await page.waitForTimeout(600);
  await page.keyboard.type(`sendtest ${kind}`, { delay: 40 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(out, `send-${stamp}-picker.png`) });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(3500);
  await page.screenshot({ path: join(out, `send-${stamp}-after.png`) });

  const received = await page.evaluate(() => (window as unknown as { __gkSent?: unknown[] }).__gkSent ?? []);
  console.log(JSON.stringify({ site, kind, received, picker: logs }, null, 2));
  console.log(`Screenshots: ${out}/send-${stamp}-{before,picker,after}.png`);
  console.log("Nothing was sent. Judge the draft in the screenshot; send by hand only into your own chat.");
}
