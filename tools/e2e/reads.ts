/**
 * End-to-end check of which keeps a connected AI reads, in headless Chromium
 * against a stand-in for the Anthropic API:
 *
 *   1. the library holds keeps from Reddit, a forum, a chat, a file, one
 *      marked not for AI, one from a private community and one whose
 *      community Reddit will not name;
 *   2. "read everything" sends only the open Reddit keeps; the rest never
 *      reach the API;
 *   3. "Ask AI about this one" on the forum keep sends that picture alone,
 *      and is refused for the marked one;
 *   4. the AI sheet says what is read in one line, the keep's panel says why
 *      a keep was not read, and its switch marks it.
 *
 *   pnpm build && pnpm e2e reads
 */
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { builtExtension } from "../ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void> } };
  runtime: { sendMessage(message: unknown): Promise<unknown> };
};

const work = mkdtempSync(join(tmpdir(), "gonnakeepthis-reads-"));
const shots = process.env.GONNAKEEPTHIS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const API = "https://api.anthropic.com";

const ffmpeg = (args: string[]) => {
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `ffmpeg: ${r.stderr}`);
};

const reddit = (n: number, more: Record<string, unknown> = {}) => ({
  site: "reddit",
  permalink: `https://www.reddit.com/r/test/comments/${n}/x/`,
  originalMediaUrl: `https://i.redd.it/${n}.png`,
  community: "test",
  nsfw: false,
  ...more,
});
const KEEPS = [
  { id: "open", source: reddit(1, { closed: false }) },
  { id: "marked", source: reddit(2, { closed: false }), notForAi: true },
  // Reddit says at reading time that only invited people see this community.
  { id: "private", source: reddit(3) },
  // Kept before the add-on read who can see a community, and Reddit refuses the thread now.
  { id: "unsure", source: reddit(4) },
  { id: "forum", source: { site: "web", permalink: "https://forum.example/t/12", originalMediaUrl: "https://forum.example/a.png", community: "forum.example", nsfw: false } },
  { id: "chat", source: { site: "web", permalink: "https://web.whatsapp.com/", originalMediaUrl: "https://web.whatsapp.com/a.png", community: "web.whatsapp.com", nsfw: false } },
  { id: "file", source: { site: "import", permalink: "file:///Pictures/memes/a.png", originalMediaUrl: "file:///Pictures/memes/a.png", community: "memes", nsfw: false } },
];
const items = KEEPS.map((k, i) => {
  // A different picture each, so no two are one keep.
  const file = join(work, `${k.id}.png`);
  ffmpeg(["-f", "lavfi", "-i", `testsrc=size=${320 + i * 16}x240`, "-frames:v", "1", file]);
  return { ...k, width: 320 + i * 16, base64: readFileSync(file).toString("base64") };
});

const extensionDir = join(work, "extension");
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions.push(`${API}/*`);
writeFileSync(manifestPath, JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(join(work, "profile"), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 900 },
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

  const calls: string[] = [];
  await context.route(`${API}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    const content = body.messages?.[0]?.content ?? [];
    calls.push(content.find((b: { type: string }) => b.type === "text")?.text ?? "");
    const reply = { intents: ["sarcasm"], tags: ["test pattern"], description: "A test pattern.", image_text: "", meme_name: null, meme_confidence: 0 };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ id: `msg_${calls.length}`, type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(reply) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 50 } }),
    });
  });
  // Reddit: thread 3 is a private community's; every other thread is refused.
  await context.route("https://www.reddit.com/**", async (route) => {
    if (!route.request().url().includes("/comments/3/")) return route.fulfill({ status: 403, body: "" });
    const thread = [
      { kind: "Listing", data: { children: [{ kind: "t3", data: { id: "3", title: "Post private", subreddit: "test", subreddit_type: "private", permalink: "/r/test/comments/3/x/" } }] } },
      { kind: "Listing", data: { children: [] } },
    ];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(thread) });
  });

  await worker.evaluate((s) => chrome.storage.local.set({ aiSettings: s }), { provider: "anthropic", anthropic: { apiKey: "sk-ant-e2e", model: "claude-haiku-5-5" }, autoEnrich: false });
  const ask = (message: Record<string, unknown>) => page.evaluate((m) => chrome.runtime.sendMessage(m), message) as Promise<{ ok: boolean; queued?: number; error?: string }>;
  const settle = async (done: (captures: Record<string, any>, jobs: Record<string, any>) => boolean) => {
    for (let i = 0; i < 150; i++) {
      const captures = await page.evaluate(readStore, "captures");
      const jobs = await page.evaluate(readStore, "jobs");
      if (done(captures, jobs)) return { captures, jobs };
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("the queue did not settle");
  };

  // ---- Read everything: only what the rule lets through is queued, and less is sent.
  const all = await ask({ type: "gonnakeepthis/enrich", ids: "all-unenriched" });
  assert.ok(all.ok, all.error);
  assert.equal(all.queued, 3, "the three unmarked Reddit keeps are queued; the forum, the chat, the file and the marked one are not");
  const first = await settle((c, j) => !!c.open?.ai && c.private?.source.closed === true && j.unsure?.status === "failed");
  assert.equal(calls.length, 1, "one keep reached the API");
  assert.match(calls[0]!, /<post_title>Post open<\/post_title>/);
  for (const k of ["marked", "private", "unsure", "forum", "chat", "file"]) assert.ok(!first.captures[k].ai, `${k} was not read`);
  assert.match(first.jobs.unsure.lastError, /didn't say whether this community is private/, "a keep Reddit will not vouch for says so plainly");
  assert.ok(!first.jobs.private || first.jobs.private.status !== "failed", "a private community's keep is held back, not failed");

  // ---- A press for one keep is the yes for a source that is off, and sends the picture alone.
  const pressed = await ask({ type: "gonnakeepthis/enrich", ids: ["forum"], asked: true });
  assert.ok(pressed.ok, pressed.error);
  await settle((c) => !!c.forum?.ai);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[1]!, /Post forum|forum\.example/, "nothing about where the forum keep is from goes along");
  // Never for the person's own mark.
  const refused = await ask({ type: "gonnakeepthis/enrich", ids: ["marked"], asked: true });
  assert.equal(refused.ok, false);
  assert.match(refused.error ?? "", /marked this one not for AI/);
  assert.equal(calls.length, 2);

  // ---- The AI sheet: one line, the list behind Change.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html#connect-ai`);
  const reads = options.getByTestId("reads-from");
  await reads.waitFor({ timeout: 10_000 });
  await reads.scrollIntoViewIfNeeded();
  assert.match(await reads.innerText(), /Reads keeps from Reddit · \d+ sources off/);
  if (shots) await options.screenshot({ path: join(shots, "ai-sheet-line.png") });
  await reads.getByRole("button", { name: "Change" }).click();
  await reads.getByText("forum.example").waitFor();
  if (shots) await options.screenshot({ path: join(shots, "ai-sheet-list.png") });

  // ---- A keep's panel says why it was not read, and its switch marks it.
  const detail = await context.newPage();
  await detail.goto(`chrome-extension://${id}/library.html?item=chat`);
  const panel = detail.getByTestId("ai-reads");
  await panel.waitFor({ timeout: 10_000 });
  assert.match(await panel.innerText(), /Not read\. It is from a chat, and chats are off\./);
  await detail.getByRole("button", { name: "Ask AI about this one" }).waitFor();
  if (shots) await detail.screenshot({ path: join(shots, "keep-not-read.png") });
  await panel.getByRole("checkbox", { name: "Not for AI" }).click();
  await detail.getByText(/You marked it not for AI/).waitFor();
  assert.equal(await detail.getByRole("button", { name: "Ask AI about this one" }).count(), 0, "a marked keep offers no asking");
  const marked = await page.evaluate(readStore, "captures");
  assert.equal(marked.chat.user.notForAi, true);
  if (shots) await detail.screenshot({ path: join(shots, "keep-marked.png") });

  // ---- The library's view of what was marked.
  const list = await context.newPage();
  await list.goto(`chrome-extension://${id}/library.html?ai=marked`);
  await list.waitForTimeout(800);
  if (shots) await list.screenshot({ path: join(shots, "library-marked.png") });

  console.log(`reads e2e: ok (${calls.length} calls)`);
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
    tx.objectStore("files").put({ contentHash, file: new Blob([bytes], { type: "image/png" }) });
    tx.objectStore("captures").put({
      schemaVersion: 18,
      id: it.id,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: "image/png", byteSize: bytes.length, animated: false, width: it.width, height: 240 },
      source: it.source,
      context: { postTitle: `Post ${it.id}`, replies: [] },
      sightings: [],
      user: { tags: [], favourite: false, ...("notForAi" in it ? { notForAi: true } : {}) },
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
  return Object.fromEntries(all.map((r) => [r.id, r]));
}
