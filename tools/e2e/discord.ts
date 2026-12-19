/**
 * Keep buttons on Discord, headless: turning Discord on registers the shared
 * sites script, Keep on an uploaded picture stores the file behind its
 * resized preview with the conversation around it, a GIF from the GIF
 * picker keeps Tenor's GIF, and a second keep of the same picture says
 * Kept. The page is hand-written in the shape recorded on the live site
 * (2026-12-10); no network.
 *
 *   pnpm build && pnpm e2e discord
 */
import { chromium, type Worker } from "playwright";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { E2E_LOOK_KEPT as KEPT } from "./moments";
import { builtExtension } from "../ext-dir";

const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
assert.ok(!JSON.stringify([manifest.host_permissions, manifest.permissions]).includes("discord"), "Discord must stay an optional permission in the build");
// Headless cannot press the permission prompt: grant as if the user said yes.
manifest.host_permissions.push("https://discord.com/*", "https://cdn.discordapp.com/*", "https://*.discordapp.net/*", "https://media.tenor.com/*");
writeFileSync(manifestPath, JSON.stringify(manifest));

declare const chrome: {
  scripting: { getRegisteredContentScripts(): Promise<Array<{ id: string }>> };
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
};

const PAGE = "https://discord.com/channels/42/158";
const SIG = "ex=6b1bdd7a&is=6b1a8bfa&hm=abc";
const PREVIEW = `https://media.discordapp.net/attachments/158/159/reaction.png?${SIG}&format=webp&width=320&height=240`;
const UPLOAD = `https://cdn.discordapp.com/attachments/158/159/reaction.png?${SIG}`;
const TENOR = "https://images-ext-1.discordapp.net/external/sig/https/media.tenor.com/abcDEF12345AAAPo/cat-dance.mp4";
const TENOR_GIF = "https://media.tenor.com/abcDEF12345AAAAC/cat-dance.gif";
const image = gradientPng(320, 240);
// A one-frame GIF is enough for a keep; its bytes differ from the PNG, so it is a second item.
const gif = Buffer.from("R0lGODlhAgACAIAAAP8AAP///yH5BAAAAAAALAAAAAACAAIAAAICRAEAOw==", "base64");
const fetched: string[] = [];

const li = (id: string, inner: string) => `<li id="chat-messages-158-${id}"><div role="article">${inner}</div></li>`;
const body = `<ol data-list-id="chat-messages" style="list-style:none;margin:0;padding:20px">
  ${li("1001", `<h3><span id="message-username-1001"><span data-text="ana">ana</span></span></h3><div id="message-content-1001">who broke prod again</div>`)}
  ${li("1002", `<h3><span id="message-username-1002"><span data-text="bob">bob</span></span></h3><div id="message-content-1002"></div><div id="message-accessories-1002"><a aria-hidden="true" href="${UPLOAD}&" data-role="img"></a><div role="button" aria-label="Image"><img id="pic" alt="Image" width="320" height="240" src="${PREVIEW}"></div></div>`)}
  ${li("1003", `<div id="message-content-1003">https://tenor.com/view/cat-dance-gif-123</div><div id="message-accessories-1003"><video id="gifv" src="${TENOR}" width="300" height="200" loop muted></video></div>`)}
  ${li("1004", `<div id="message-content-1004">lmao</div>`)}
</ol>`;

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url.startsWith(PAGE)) return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Discord | #general | ce's server</title><body>${body}</body>` });
    fetched.push(url);
    if (url.startsWith("https://cdn.discordapp.com/attachments/") || url.startsWith("https://media.discordapp.net/")) return route.fulfill({ contentType: "image/png", body: image });
    if (url === TENOR_GIF) return route.fulfill({ contentType: "image/gif", body: gif });
    return route.fulfill({ status: 404, body: "" });
  });

  const registered = () => worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));
  await worker.evaluate(() => chrome.storage.local.set({ "gonnakeepthis:sites": ["discord"] }));
  for (let i = 0; i < 50 && !(await registered()).includes("site-discord"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok((await registered()).includes("site-discord"), "the sites script is registered for Discord");

  const page = await context.newPage();
  await page.goto(PAGE);
  const keep = page.locator("gonnakeepthis-save button.keep");
  const keepOver = async (selector: string) => {
    await page.mouse.move(0, 0);
    await page.locator(selector).hover();
    await keep.waitFor({ state: "visible" });
    await keep.click();
    await page.waitForFunction(() => {
      const b = document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep");
      return b && b.textContent !== "Keeping…" && !/^Keep/.test(b.textContent ?? "");
    });
    assert.equal(await keep.textContent(), KEPT, `keep failed: ${await keep.getAttribute("title")}`);
  };

  // 1. The uploaded picture: its file, not the preview.
  await keepOver("#pic");
  assert.ok(fetched.some((u) => u.startsWith(UPLOAD)), "the worker fetched the upload itself");
  // 2. The GIF-picker GIF: Tenor's GIF file.
  await keepOver("#gifv");

  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  const captures = await library.evaluate(async () => {
    const db: IDBDatabase = await new Promise((ok, fail) => {
      const req = indexedDB.open("gonnakeepthis-library");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all = await new Promise<any[]>((ok) => {
      const req = db.transaction("captures").objectStore("captures").getAll();
      req.onsuccess = () => ok(req.result);
    });
    db.close();
    return all;
  });
  const pic = captures.find((c) => c.source.originalMediaUrl === UPLOAD);
  assert.ok(pic, `the picture is kept from its upload (got ${captures.map((c) => c.source.originalMediaUrl).join(", ")})`);
  assert.equal(pic.source.site, "discord");
  assert.equal(pic.source.permalink, "https://discord.com/channels/42/158/1002");
  assert.equal(pic.source.author, "bob");
  assert.equal(pic.source.community, "ce's server #general");
  assert.equal(pic.source.closed, true);
  assert.equal(pic.context.parentText, "who broke prod again");
  const tenor = captures.find((c) => c.source.originalMediaUrl === TENOR_GIF);
  assert.ok(tenor, "the GIF is kept as Tenor's GIF");
  assert.equal(tenor.context.mediaText, "cat dance");
  assert.deepEqual(tenor.context.replies, ["lmao"]);

  // 3. Seen again after a reload: Kept, from the index of addresses.
  await page.reload();
  await page.mouse.move(0, 0);
  await page.locator("#pic").hover();
  await keep.waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector("gonnakeepthis-save")?.shadowRoot?.querySelector("button.keep")?.textContent === "Kept", undefined, { timeout: 5000 });
  console.log("discord e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
