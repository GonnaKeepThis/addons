/**
 * End-to-end check of the picker in reply boxes beyond Reddit, in headless
 * Chromium: a Discord-shaped chat, a GitHub-shaped comment box and a page
 * the picker knows nothing about. The pages are hand-written in the shape of
 * each site's composer and take pasted files the way the sites do (a preview
 * next to the box, an upload's markdown in the textarea). No network.
 *
 * What this proves: a real browser carries the file through the synthetic
 * paste (name, type and bytes), GIFs go in animated instead of opening the
 * download menu, the reply context is read, and a page that ignores the
 * paste gets the clipboard as before. What it cannot: that the live sites
 * still use these attributes (tools/live, on a logged-in profile).
 *
 * The worker injects the picker as the shortcut does; the copied build's
 * manifest grants the test hosts, since nothing can press the shortcut here.
 *
 *   pnpm build && pnpm e2e:chat
 */
import { chromium, type Worker } from "playwright";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
for (const host of ["discord.com", "github.com", "x.com", "slack.com", "whatsapp.com"])
  assert.ok(!JSON.stringify([manifest.host_permissions, manifest.permissions]).includes(host), `${host} must stay optional in the build`);
manifest.host_permissions.push("https://discord.com/*", "https://github.com/*", "https://notes.example/*", "https://web.whatsapp.com/*");
writeFileSync(manifestPath, JSON.stringify(manifest));

const DISCORD = "https://discord.com/channels/1/2";
const GITHUB = "https://github.com/acme/app/issues/7";
const OTHER = "https://notes.example/";
const WHATSAPP = "https://web.whatsapp.com/";

/** Shared by the fake pages: show a pasted file as a preview, and record what arrived. */
const TAKES_PASTES = `
  window.__pasted = [];
  function takePastes(box, into, markdownInto) {
    box.addEventListener("paste", async (e) => {
      const file = e.clipboardData && e.clipboardData.files[0];
      if (!file) return;
      e.preventDefault();
      const head = [...new Uint8Array(await file.slice(0, 6).arrayBuffer())].map((b) => String.fromCharCode(b)).join("");
      window.__pasted.push({ name: file.name, type: file.type, size: file.size, head });
      if (markdownInto) { markdownInto.value += "![" + file.name + "](https://github.com/user-attachments/assets/1)"; return; }
      const img = document.createElement("img");
      img.src = URL.createObjectURL(file);
      img.style.cssText = "height:80px;border-radius:8px";
      into.append(img);
    });
  }`;

const pages: Record<string, string> = {
  // WhatsApp Web turns a pasted GIF still, so the picker sends a short video made on the device.
  [WHATSAPP]: `<!doctype html><title>WhatsApp</title><body style="font:15px sans-serif;background:#efeae2;margin:0">
    <main style="display:flex;flex-direction:column;height:100vh;justify-content:flex-end">
      <div class="message-in"><span class="selectable-text">who's coming tonight</span></div>
      <footer style="background:#f0f2f5;padding:10px"><div class="preview"></div>
        <div contenteditable="true" data-tab="10" id="box" style="background:#fff;border-radius:8px;min-height:22px;padding:8px"></div>
      </footer>
    </main>
    <script>${TAKES_PASTES}; takePastes(document.getElementById("box"), document.querySelector(".preview"));</script>`,
  [DISCORD]: `<!doctype html><title>#general</title><body style="font:15px sans-serif;background:#313338;color:#dbdee1;margin:0">
    <main style="display:flex;flex-direction:column;height:100vh;justify-content:flex-end;padding:16px;box-sizing:border-box">
      <ol data-list-id="chat-messages" style="list-style:none;padding:0">
        <li id="chat-messages-1"><b>ana</b><div id="message-content-1">who's coming tonight</div></li>
        <li id="chat-messages-2"><b>dan</b><div id="message-content-2">my landlord kept the whole deposit again</div></li>
      </ol>
      <form style="background:#383a40;border-radius:8px;padding:10px">
        <div class="attachments" style="display:flex;gap:8px"></div>
        <div role="textbox" data-slate-editor="true" contenteditable="true" id="box" style="min-height:22px;outline:none"></div>
      </form>
    </main>
    <script>${TAKES_PASTES}; takePastes(document.getElementById("box"), document.querySelector(".attachments"));</script>`,
  [GITHUB]: `<!doctype html><title>Crash on start</title><body style="font:14px sans-serif;margin:24px">
    <h1><bdi class="js-issue-title">Crash on start</bdi></h1>
    <div class="comment-body">It crashes when I open the settings</div>
    <form><file-attachment><textarea id="box" style="width:600px;height:120px"></textarea></file-attachment></form>
    <script>${TAKES_PASTES}; takePastes(document.querySelector("file-attachment"), null, document.getElementById("box"));</script>`,
  [OTHER]: `<!doctype html><title>notes</title><body style="margin:24px"><textarea id="box" style="width:500px;height:100px"></textarea>`,
};

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1100, height: 760 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://") || url.startsWith("blob:")) return route.continue();
    const body = pages[url];
    return body ? route.fulfill({ contentType: "text/html", body }) : route.fulfill({ status: 404, body: "" });
  });

  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  await library.waitForLoadState("networkidle");
  await library.evaluate(seed);

  const open = async (url: string) => {
    await worker.evaluate(async (u) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chrome = (globalThis as any).chrome;
      const [tab] = await chrome.tabs.query({ url: u });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
    }, url);
    await new Promise((r) => setTimeout(r, 500));
  };

  // 1. Discord: the GIF goes into the draft as a file, still a GIF, and the message above is the context.
  const discord = await context.newPage();
  await discord.goto(DISCORD);
  await discord.focus("#box");
  await open(DISCORD);
  await discord.keyboard.type("party");
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(await discord.evaluate(() => document.querySelector("gonnakeepthis-picker") !== null), "the picker should be in the page");
  await discord.screenshot({ path: join(out, "chat-discord-picker.png") });
  await discord.keyboard.press("Enter");
  await new Promise((r) => setTimeout(r, 800));
  const pasted = await discord.evaluate(() => (window as unknown as { __pasted: unknown[] }).__pasted);
  console.log("discord got:", pasted);
  assert.deepEqual(pasted, [{ name: "reaction.gif", type: "image/gif", size: 35, head: "GIF89a" }], "the original GIF should arrive as a file");
  assert.equal(await discord.locator(".attachments img").count(), 1, "the draft should show it");
  await discord.screenshot({ path: join(out, "chat-discord-inserted.png") });
  const discordUse = await usesOf(library, "e2e-party");
  assert.equal(discordUse.count, 1, "the insert counts as a use");

  // 1b. Discord takes several in one message: ⇧→ picks a run, Enter sends them in order. Shot at night.
  await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({ look: "night" }));
  await discord.focus("#box");
  await open(DISCORD);
  await discord.keyboard.press("ControlOrMeta+A");
  await discord.keyboard.press("Backspace");
  await new Promise((r) => setTimeout(r, 400));
  await discord.keyboard.press("Shift+ArrowRight");
  await new Promise((r) => setTimeout(r, 200));
  await discord.screenshot({ path: join(out, "chat-discord-several.png") });
  const before = await discord.locator(".attachments img").count();
  await discord.keyboard.press("Enter");
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(await discord.locator(".attachments img").count(), before + 2, "both picked pictures go into the draft");
  await worker.evaluate(() => (globalThis as unknown as { chrome: { storage: { local: { set(v: object): Promise<void> } } } }).chrome.storage.local.set({ look: "day" }));

  // 2. GitHub: a still goes in as an upload; the comment above is the context.
  const github = await context.newPage();
  await github.goto(GITHUB);
  await github.focus("#box");
  await open(GITHUB);
  await github.keyboard.type("smug");
  await new Promise((r) => setTimeout(r, 400));
  await github.keyboard.press("Enter");
  await new Promise((r) => setTimeout(r, 800));
  const value = await github.inputValue("#box");
  console.log("github textarea:", value);
  await github.screenshot({ path: join(out, "chat-github.png") });
  assert.match(value, /^!\[reaction\.png\]\(/, "GitHub's upload markdown should be in the box");

  // 3. A page that ignores pastes: copied to the clipboard as before.
  const other = await context.newPage();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://notes.example" });
  await other.goto(OTHER);
  await other.focus("#box");
  await open(OTHER);
  await other.keyboard.type("smug");
  await new Promise((r) => setTimeout(r, 400));
  await other.keyboard.press("Enter");
  await new Promise((r) => setTimeout(r, 2000));
  const clip = await other.evaluate(async () => (await navigator.clipboard.read())[0]?.types[0]);
  assert.equal(clip, "image/png", "a page that does not take the file gets the clipboard");
  assert.equal(await other.inputValue("#box"), "", "and nothing is typed into it");

  // 4. WhatsApp: a GIF goes in as a short MP4 made on the device, never as the GIF it would flatten.
  await library.evaluate(seedGif, readFileSync(join(root, "tools/live/fixtures/moving-square.gif")).toString("base64"));
  const whatsapp = await context.newPage();
  await whatsapp.goto(WHATSAPP);
  await whatsapp.focus("#box");
  await open(WHATSAPP);
  await whatsapp.keyboard.type("wiggle");
  await new Promise((r) => setTimeout(r, 600));
  await whatsapp.screenshot({ path: join(out, "chat-whatsapp-picker.png") });
  await whatsapp.keyboard.press("Enter");
  await whatsapp.waitForFunction(() => (window as unknown as { __pasted: unknown[] }).__pasted.length > 0, undefined, { timeout: 20_000 });
  const video = await whatsapp.evaluate(() => (window as unknown as { __pasted: Array<{ name: string; type: string; size: number }> }).__pasted);
  console.log("whatsapp got:", video);
  assert.equal(video.length, 1);
  assert.equal(video[0]!.type, "video/mp4", "WhatsApp should get a video, not the GIF it would turn still");
  assert.match(video[0]!.name, /\.mp4$/);
  assert.ok(video[0]!.size > 500, "the video has frames in it");

  // 5. The uses remember where they were made, and what they answered.
  const uses = await library.evaluate(readUses);
  console.log("uses:", JSON.stringify(uses));
  assert.ok(uses.some((u) => u.site === "discord" && /landlord/.test(u.replyTo ?? "")), "the Discord use carries the message it answered");
  assert.ok(uses.some((u) => u.site === "github" && /crashes/.test(u.replyTo ?? "")), "the GitHub use carries the comment it answered");

  console.log(`chat e2e passed; screenshots in ${out}`);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: a real moving GIF, tagged "wiggle". */
async function seedGif(b64: string): Promise<void> {
  const file = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/gif" });
  const contentHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const at = new Date().toISOString();
  const capture = {
    schemaVersion: 1,
    id: "e2e-wiggle",
    contentHash,
    createdAt: at,
    updatedAt: at,
    media: { mimeType: "image/gif", byteSize: file.size, width: 64, height: 64, animated: true },
    source: { site: "reddit", permalink: "https://www.reddit.com/r/e2e/comments/1/wiggle/", originalMediaUrl: "https://i.redd.it/e2e-wiggle.gif", community: "e2e", nsfw: false },
    context: { postTitle: "wiggle", replies: [] },
    user: { tags: ["wiggle"], favourite: false },
    usage: { count: 0 },
  };
  await new Promise<void>((ok, fail) => {
    const tx = db.transaction(["captures", "files"], "readwrite");
    tx.objectStore("captures").put(capture);
    tx.objectStore("files").put({ contentHash, file });
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
  });
  db.close();
}

/** Runs in the library page: a GIF and a still, with tags to search by. */
async function seed(): Promise<void> {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  // The smallest valid GIF: 1x1, one frame.
  const gifBytes = Uint8Array.from(atob("R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs="), (c) => c.charCodeAt(0));
  const canvas = new OffscreenCanvas(200, 150);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#7f8c8d";
  ctx.fillRect(0, 0, 200, 150);
  const png = await canvas.convertToBlob({ type: "image/png" });
  const specs = [
    { slug: "party", file: new Blob([gifBytes], { type: "image/gif" }), tags: ["party", "celebration"], animated: true },
    { slug: "smug", file: png, tags: ["smug agreement"], animated: false },
  ];
  const at = new Date().toISOString();
  for (const s of specs) {
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await s.file.arrayBuffer()));
    const capture = {
      schemaVersion: 1,
      id: `e2e-${s.slug}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: s.file.type, byteSize: s.file.size, width: 200, height: 150, animated: s.animated },
      source: { site: "reddit", permalink: `https://www.reddit.com/r/e2e/comments/1/${s.slug}/`, originalMediaUrl: `https://i.redd.it/e2e-${s.slug}`, community: "e2e", nsfw: false },
      context: { postTitle: s.slug, replies: [] },
      user: { tags: s.tags, favourite: false },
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
}

async function usesOf(page: import("playwright").Page, id: string): Promise<{ count: number }> {
  return page.evaluate(async (want) => {
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const capture = await new Promise<{ usage: { count: number } }>((ok, fail) => {
      const req = db.transaction("captures").objectStore("captures").get(want);
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    db.close();
    return { count: capture.usage.count };
  }, id);
}

/** Runs in the library page: every use recorded on any capture. */
async function readUses(): Promise<Array<{ site?: string; replyTo?: string }>> {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const all = await new Promise<Array<Record<string, unknown>>>((ok, fail) => {
    const req = db.transaction("captures").objectStore("captures").getAll();
    req.onsuccess = () => ok(req.result as Array<Record<string, unknown>>);
    req.onerror = () => fail(req.error);
  });
  db.close();
  return JSON.parse(JSON.stringify(all.flatMap((c) => ((c.usage as { recent?: unknown[] })?.recent ?? []) as Array<{ site?: string; replyTo?: string }>)));
}
