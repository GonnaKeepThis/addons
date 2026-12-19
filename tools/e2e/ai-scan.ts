/**
 * End-to-end check of "Tag everything" (options page) in headless Chromium,
 * against a stand-in for the Anthropic API:
 *
 *   1. a still, a small GIF, a large GIF and an MP4 are put in the library,
 *      with Reddit context;
 *   2. with the Anthropic provider chosen, "all-unenriched" queues all four;
 *   3. every one ends up tagged (none skipped, none failed), animations
 *      are sent as several frames, and the conversation text reaches the model.
 *
 *   pnpm build && pnpm e2e:ai
 */
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
  runtime: { sendMessage(message: unknown): Promise<unknown> };
};

const work = mkdtempSync(join(tmpdir(), "gonnakeepthis-ai-"));
const API = "https://api.anthropic.com";

// Media made by ffmpeg: what Reddit hands out is GIFs and MP4s of this kind.
const ffmpeg = (args: string[]) => {
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `ffmpeg: ${r.stderr}`);
};
ffmpeg(["-f", "lavfi", "-i", "testsrc=size=480x360:rate=10:duration=3", join(work, "small.gif")]);
ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=800x450:rate=12:duration=6,noise=alls=40:allf=t", join(work, "big.gif")]);
ffmpeg(["-f", "lavfi", "-i", "testsrc=size=640x480:rate=25:duration=4", "-pix_fmt", "yuv420p", "-c:v", "libx264", join(work, "clip.mp4")]);
ffmpeg(["-f", "lavfi", "-i", "testsrc=size=480x360", "-frames:v", "1", join(work, "still.png")]);

const items = [
  { id: "still", file: "still.png", mimeType: "image/png", animated: false, width: 480, height: 360 },
  { id: "small-gif", file: "small.gif", mimeType: "image/gif", animated: true, width: 480, height: 360 },
  { id: "big-gif", file: "big.gif", mimeType: "image/gif", animated: true, width: 800, height: 450 },
  { id: "mp4", file: "clip.mp4", mimeType: "video/mp4", animated: true, width: 640, height: 480, durationMs: 4000 },
].map((i) => ({ ...i, base64: readFileSync(join(work, i.file)).toString("base64") }));

const extensionDir = join(work, "extension");
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions.push(`${API}/*`);
writeFileSync(manifestPath, JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(join(work, "profile"), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
await context.addInitScript({ content: "globalThis.__name = (f) => f;" });

let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/library.html`);
  await page.evaluate(putItems, items);

  // The stand-in API: records what was sent, answers like the real one.
  const calls: Array<{ images: number; text: string }> = [];
  await context.route(`${API}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    const content = body.messages?.[0]?.content ?? [];
    calls.push({
      images: content.filter((b: { type: string }) => b.type === "image").length,
      text: content.find((b: { type: string }) => b.type === "text")?.text ?? "",
    });
    const reply = { intents: ["sarcasm"], tags: ["ceausescu", "test pattern"], description: "A test pattern.", image_text: "", meme_name: null, meme_confidence: 0 };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: `msg_${calls.length}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: JSON.stringify(reply) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 50 },
      }),
    });
  });

  // Reddit: the MP4's thread has grown since the save; the others are 403 (logged out).
  await context.route("https://www.reddit.com/**", async (route) => {
    if (!route.request().url().includes("/comments/3/")) return route.fulfill({ status: 403, body: "" });
    const thread = [
      { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "3", title: "Post mp4", subreddit: "AsaCumEramOdata", permalink: "/r/test/comments/3/x/", selftext: "Din arhiva TVR" } }] } },
      { kind: "Listing", data: { children: [{ kind: "t1", data: { id: "c1", body: "Nea Nicu dând cu bâta", score: 40 } }] } },
    ];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(thread) });
  });

  await worker.evaluate(
    (s) => chrome.storage.local.set({ aiSettings: s }),
    { provider: "anthropic", anthropic: { apiKey: "sk-ant-e2e", model: "claude-haiku-5-5" }, autoEnrich: false },
  );
  const response = (await page.evaluate(() => chrome.runtime.sendMessage({ type: "gonnakeepthis/enrich", ids: "all-unenriched" }))) as {
    ok: boolean;
    queued?: number;
    error?: string;
  };
  assert.ok(response.ok, response.error);
  assert.equal(response.queued, items.length, "every untagged item is queued");

  let ai: Record<string, any> = {};
  for (let i = 0; i < 300; i++) {
    ai = await page.evaluate(readStore, "captures");
    if (items.every((it) => ai[it.id]?.ai)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const jobs = await page.evaluate(readStore, "jobs");
  const untagged = items.filter((it) => !ai[it.id]?.ai).map((it) => it.id);
  if (untagged.length) console.error("jobs left:", JSON.stringify(jobs, null, 1));
  assert.deepEqual(untagged, [], "every item is tagged by the bulk run");
  assert.equal(calls.length, items.length, "one call per item");
  const byKind = Object.fromEntries(items.map((it) => [it.id, calls.find((c) => c.text.includes(`<post_title>Post ${it.id}</post_title>`))]));
  assert.equal(byKind.still?.images, 1, "a still is one image");
  for (const k of ["small-gif", "big-gif", "mp4"]) assert.ok((byKind[k]?.images ?? 0) >= 2, `${k} is sent as several frames (got ${byKind[k]?.images})`);
  for (const c of calls) assert.match(c.text, /Ceaușescu/, "the comments reach the model");
  assert.match(byKind.mp4?.text ?? "", /Nea Nicu dând cu bâta/, "a re-read thread's new comments reach the model");
  assert.match(byKind.mp4?.text ?? "", /<posted_with>Din arhiva TVR/, "and the post's own text");
  assert.ok(ai.mp4.context.replies.includes("Nea Nicu dând cu bâta"), "the re-read conversation is saved with the tags");
  assert.deepEqual(ai.still.context.replies, ["Ceaușescu cu bâta, clasic"], "a thread that cannot be read leaves the stored context alone");

  // The options page reports the finished queue without leftovers.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html#ai`);
  await options.waitForTimeout(800);
  assert.equal(await options.getByText("could not be tagged").count(), 0);
  console.log(`ai scan e2e: ok (${calls.map((c) => c.images).join("/")} frames per call)`);
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);

// --- page functions -----------------------------------------------------------

async function putItems(list: typeof items) {
  // Wait for the page to make its library: opening it first would make an empty one.
  while (!(await indexedDB.databases()).some((d) => d.name === "gonnakeepthis-library" && (d.version ?? 0) > 1)) await new Promise((r) => setTimeout(r, 50));
  const db: IDBDatabase = await new Promise((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  for (const [i, it] of list.entries()) {
    const bytes = Uint8Array.from(atob(it.base64), (c) => c.charCodeAt(0));
    const contentHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const at = new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
    const tx = db.transaction(["captures", "files"], "readwrite");
    tx.objectStore("files").put({ contentHash, file: new Blob([bytes], { type: it.mimeType }) });
    tx.objectStore("captures").put({
      schemaVersion: 3,
      id: it.id,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: {
        mimeType: it.mimeType,
        byteSize: bytes.length,
        animated: it.animated,
        width: it.width,
        height: it.height,
        ...("durationMs" in it ? { durationMs: it.durationMs } : {}),
      },
      // Kept by a visitor (nobody signed in to Reddit): the community is known to be open.
      source: { site: "reddit", permalink: `https://www.reddit.com/r/test/comments/${i}/x/`, originalMediaUrl: `https://i.redd.it/${i}.gif`, community: "AsaCumEramOdata", nsfw: false, closed: false },
      context: { postTitle: `Post ${it.id}`, replies: ["Ceaușescu cu bâta, clasic"] },
      sightings: [],
      user: { tags: [], favourite: false },
      usage: { count: 0, recent: [] },
    });
    await new Promise((ok) => (tx.oncomplete = ok));
  }
  db.close();
}

async function readStore(store: string): Promise<Record<string, any>> {
  // Wait for the page to make its library: opening it first would make an empty one.
  while (!(await indexedDB.databases()).some((d) => d.name === "gonnakeepthis-library" && (d.version ?? 0) > 1)) await new Promise((r) => setTimeout(r, 50));
  const db: IDBDatabase = await new Promise((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const all: Array<Record<string, any>> = await new Promise((ok) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => ok(req.result);
  });
  db.close();
  return Object.fromEntries(all.map((c) => [c.id, c]));
}
