/**
 * End-to-end check of the quick picker in headless Chromium, against a
 * recorded Reddit page (no network: every request is answered locally).
 *
 *   pnpm build && pnpm e2e
 *
 * The shortcut itself cannot be pressed from a script (browser shortcuts
 * never reach automation), so the test does what the shortcut handler does:
 * inject the picker script into the tab. Screenshots go to
 * tools/e2e/out/ (or GONNAKEEPTHIS_E2E_OUT).
 */
import { chromium, type Worker } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { isParked } from "./parked";
import { builtExtension } from "../ext-dir";

const root = resolve(import.meta.dirname, "../..");
const extensionDir = builtExtension("chrome");
const fixture = readFileSync(join(root, "packages/adapter-reddit/fixtures/recorded/comments-giphy-pics.html"), "utf8");
const out = process.env.GONNAKEEPTHIS_E2E_OUT ?? join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const THREAD = "https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/";

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  // New headless; the old one never starts extension service workers.
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

let failed = false;
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;

  // tsx keeps function names with a __name helper that page contexts lack.
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

  // Nothing leaves the machine: the thread is the recorded page, everything else is empty.
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    if (url === THREAD) {
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><title>pie</title></head><body>${fixture}</body></html>` });
    }
    return route.fulfill({ status: 404, body: "" });
  });

  // 1. Seed the library: opening the library page creates the database, then raw records go in.
  const library = await context.newPage();
  await library.goto(`chrome-extension://${extensionId}/library.html`);
  await library.waitForLoadState("networkidle");
  const seeded = await library.evaluate(seedLibrary);
  console.log(`seeded ${seeded} items`);

  // 2. The Reddit thread, with a reply box open under the first comment (the
  //    recording is logged out, so the box is added the way Reddit nests it).
  const page = await context.newPage();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://www.reddit.com" });
  await page.goto(THREAD);
  await page.evaluate(() => {
    const comment = document.querySelector("shreddit-comment")!;
    // The recorded first comment is a GIF with no words; give it some, as the comment being replied to.
    const words = document.getElementById(`${comment.getAttribute("thingid")}-comment-rtjson-content`);
    if (words) words.textContent = "My landlord kept the whole deposit again";
    const host = document.createElement("comment-composer-host");
    host.style.cssText = "display:block;margin:12px 0;padding:8px;border:1px solid #ccc;border-radius:16px;background:#fff";
    const shadowRoot = host.attachShadow({ mode: "open" });
    shadowRoot.innerHTML = `<div contenteditable="true" id="editor" style="min-height:48px;font:14px sans-serif;outline:none">Totally agree </div>`;
    comment.prepend(host);
    host.scrollIntoView({ block: "center" });
    (shadowRoot.getElementById("editor") as HTMLElement).focus();
  });
  await page.bringToFront();

  const openPicker = async () => {
    await worker.evaluate(async (url) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chrome = (globalThis as any).chrome;
      const [tab] = await chrome.tabs.query({ url });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["/content-scripts/picker.js"] });
    }, THREAD);
    await page.waitForTimeout(400);
  };
  const focusedInPage = () =>
    page.evaluate(() => {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return el ? `${el.tagName.toLowerCase()}#${el.id}` : "none";
    });

  // 3. Open, check it lists the library, search, pick.
  await openPicker();
  assert.equal(await focusedInPage(), "gonnakeepthis-picker#", "focus should move into the picker");
  await page.screenshot({ path: join(out, "picker-open.png") });

  await page.keyboard.type("smug");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "picker-search.png") });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, "picker-copied.png") });

  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const type = items[0]?.types[0];
    if (!type) return undefined;
    const blob = await items[0]!.getType(type);
    const bitmap = await createImageBitmap(blob);
    return { type, width: bitmap.width, height: bitmap.height };
  });
  console.log("clipboard:", clip);
  assert.equal(clip?.type, "image/png", "a PNG should be on the clipboard");
  assert.equal(clip?.width, 400, "the full picture, not the thumbnail");
  assert.equal(await focusedInPage(), "div#editor", "focus should be back in the reply box");

  const uses = await library.evaluate(useCounts);
  console.log("uses:", uses);
  assert.equal(uses["smug"], 1, "the pick should count as a use");

  // 3a. Reopened in the same thread with nothing typed, what was just sent
  //     here steps aside (dimmed, "sent here"). Seen in the screenshot; the
  //     ordering itself is covered by lib/picker/sent-here.test.ts.
  await openPicker();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "picker-sent-here.png") });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const sentHere = await worker.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chrome = (globalThis as any).chrome;
    const key = "gonnakeepthis:sent-here";
    const value = (await chrome.storage.local.get(key))[key];
    // Forget it, so the suggestions below are tested on their own.
    await chrome.storage.local.remove(key);
    return value;
  });
  assert.equal(Object.keys(sentHere ?? {}).length, 1, "the pick should be remembered for this thread");

  // 3b. Suggestions: that pick remembered the comment it replied to. Reopened
  //     on the same comment with an empty search, the picker puts it first,
  //     ahead of "this is fine" (12 uses), which leads the plain order.
  //     Parked (apps/extension/lib/parked.ts): nothing is reordered or measured.
  if (isParked("suggestions")) {
    const stats = await worker.evaluate(async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chrome = (globalThis as any).chrome;
      return (await chrome.storage.local.get("gonnakeepthis:suggest-stats"))["gonnakeepthis:suggest-stats"];
    });
    assert.equal(stats, undefined, "parked suggestions measure nothing");
  } else {
  await openPicker();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "picker-suggested.png") });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  const afterSuggest = await library.evaluate(useCounts);
  assert.equal(afterSuggest["smug"], 2, "the first suggestion should be the one used on this comment before");
  const stats = await worker.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chrome = (globalThis as any).chrome;
    return (await chrome.storage.local.get("gonnakeepthis:suggest-stats"))["gonnakeepthis:suggest-stats"];
  });
  console.log("suggestion stats:", stats);
  assert.equal(stats?.picks, 2, "both picks while replying are measured");
  // The first pick had no history to go on (same rank in both orders); the second was first only with suggestions.
  assert.equal(stats?.firstSuggested, 1, "the second pick was first in the suggested order");
  assert.equal(stats?.firstPlain, 0, "and first in neither pick's plain order");
  }

  // 4. An animated item: Enter offers choices; Copy link puts the URL on the clipboard.
  await openPicker();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("celebr");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(out, "picker-gif-actions.png") });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  console.log("link:", link);
  assert.equal(link, "https://i.redd.it/e2e-party.gif");

  // 5. Escape closes and gives focus back; the shortcut again toggles.
  await openPicker();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  assert.equal(await focusedInPage(), "div#editor");
  await openPicker();
  await openPicker();
  assert.equal(await focusedInPage(), "div#editor", "a second press should close it");

  // 6. No reply box focused: the picker opens in the middle of the page.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(() => {
    const host = document.querySelector("comment-composer-host") as HTMLElement;
    (host.shadowRoot!.getElementById("editor") as HTMLElement).blur();
  });
  await openPicker();
  await page.screenshot({ path: join(out, "picker-no-composer.png") });
  // Nothing typed, no reply to fit: Recent, your go-tos, everything else.
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "picker-sections.png") });
  await page.keyboard.press("Escape");

  // 7. The usage diary (on by default for an unpacked install): sessions and
  //    picks are there, and none of them holds the comment's words or an id.
  //    Parked: it writes nothing at all.
  await page.waitForTimeout(400);
  const diary = await library.evaluate(readDiary);
  if (isParked("diary")) assert.deepEqual(diary, [], "a parked diary writes nothing");
  else {
  const kinds = diary.map((e) => `${e.kind}:${(e.outcome ?? e.action ?? "") as string}`);
  console.log("diary:", kinds.join(" "));
  for (const k of ["picker:copied", "picker:link", "picker:escaped", "picker:toggled", "pick:copied", "pick:link"])
    assert.ok(kinds.includes(k), `the diary should hold ${k}`);
  const text = JSON.stringify(diary);
  assert.ok(!text.includes("landlord"), "no comment text in the diary");
  assert.ok(!/"id":/.test(text), "no item ids in the diary");
  if (!isParked("suggestions")) assert.ok(diary.some((e) => e.kind === "pick" && e.suggestedRank === 1), "picks while replying carry both ranks");
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/options.html#diary`);
  await settings.getByTestId("diary-report").waitFor();
  const report = await settings.getByTestId("diary-report").innerText();
  console.log("diary report:", report.replace(/\n/g, " | "));
  assert.match(report, /Picker: \d+ sessions/);
  await settings.locator("#diary").screenshot({ path: join(out, "diary-settings.png") });
  }

  console.log(`picker e2e passed; screenshots in ${out}`);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: the diary's rows, oldest first. */
function readDiary(): Promise<Array<Record<string, unknown>>> {
  return new Promise((done, fail) => {
    const open = indexedDB.open("gonnakeepthis-diary");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const req = open.result.transaction("events").objectStore("events").getAll();
      req.onsuccess = () => done(req.result as Array<Record<string, unknown>>);
      req.onerror = () => fail(req.error);
    };
  });
}

/** Runs in the library page. Writes captures and files straight into the extension's IndexedDB. */
async function seedLibrary(): Promise<number> {
  const specs = [
    { label: "smug", colour: "#7f8c8d", title: "Trains in Germany are on time, apparently", tags: ["smug agreement", "told you so"], uses: 0, gif: false },
    { label: "sure jan", colour: "#c0392b", title: "I'm totally going to the gym tomorrow", tags: ["disbelief", "sarcasm"], uses: 7, gif: false },
    { label: "this is fine", colour: "#e67e22", title: "Deploying on a Friday", tags: ["denial", "chaos"], uses: 12, gif: false },
    { label: "party", colour: "#27ae60", title: "Finally adopted a dog", tags: ["celebration", "wholesome"], uses: 2, gif: true },
    { label: "wait what", colour: "#2980b9", title: "TIL octopuses have three hearts", tags: ["confusion"], uses: 0, gif: false },
    { label: "slow clap", colour: "#16a085", title: "Replied-all to the whole company", tags: ["sarcastic applause"], uses: 3, gif: false },
  ];
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const now = Date.now();
  for (const [i, s] of specs.entries()) {
    const canvas = new OffscreenCanvas(400, 300);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = s.colour;
    ctx.fillRect(0, 0, 400, 300);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 44px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(s.label.toUpperCase(), 200, 165);
    const png = await canvas.convertToBlob({ type: "image/png" });
    const file = s.gif ? new Blob([await png.arrayBuffer()], { type: "image/gif" }) : png;
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 36e5).toISOString();
    const slug = s.label.replace(/\W+/g, "-");
    const capture = {
      schemaVersion: 1,
      id: `e2e-${slug}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: file.type, byteSize: file.size, width: 400, height: 300, animated: s.gif },
      source: {
        site: "reddit",
        permalink: `https://www.reddit.com/r/e2e/comments/${i}/${slug}/`,
        originalMediaUrl: `https://i.redd.it/e2e-${slug}.${s.gif ? "gif" : "png"}`,
        community: "e2e",
        nsfw: false,
      },
      context: { postTitle: s.title, replies: [] },
      user: { tags: s.tags, favourite: false },
      usage: s.uses ? { count: s.uses, lastUsedAt: at } : { count: 0 },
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
  return specs.length;
}

/** Runs in the library page: label -> use count. */
async function useCounts(): Promise<Record<string, number>> {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const all = await new Promise<Array<{ id: string; usage: { count: number } }>>((ok, fail) => {
    const req = db.transaction("captures").objectStore("captures").getAll();
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  db.close();
  return Object.fromEntries(all.map((c) => [c.id.replace(/^e2e-/, "").replace(/-/g, " "), c.usage.count]));
}

