/**
 * End-to-end check of encrypted sync in headless Chromium: browser A adds
 * the demo items, turns on sync with a passphrase and syncs to a fake S3
 * bucket; the bucket holds only ciphertext and scrambled names; browser B
 * is refused with a wrong passphrase and gets the library with the right
 * one. No network: the bucket is a signature-checking fake.
 *
 * Headless Chromium cannot click permission prompts, so the test runs a
 * copy of the build whose manifest grants the bucket's origin up front.
 *
 *   pnpm build && pnpm e2e:sync
 */
import { chromium, type BrowserContext } from "playwright";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fakeS3 } from "../../packages/storage-s3/src/testing";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void>; get(key: string): Promise<Record<string, unknown>> } } };

const ENDPOINT = "https://s3.test";
const extensionDir = mkdtempSync(join(tmpdir(), "gonnakeepthis-ext-"));
cpSync(builtExtension("chrome"), extensionDir, { recursive: true });
const manifestPath = join(extensionDir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions.push(`${ENDPOINT}/*`);
writeFileSync(manifestPath, JSON.stringify(manifest));

const s3 = fakeS3();
const SETTINGS = {
  enabled: true,
  preset: "minio",
  endpoint: ENDPOINT,
  region: "us-east-1",
  bucket: "bkt",
  prefix: "gonnakeepthis/",
  pathStyle: true,
  accessKeyId: "k",
  secretAccessKey: "s",
  autoSyncMinutes: 0,
  encrypt: true,
  masterKey: "",
};

async function browser() {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route(`${ENDPOINT}/**`, async (route) => {
    const r = route.request();
    const data = r.postDataBuffer();
    const res = await s3.fetchFn(r.url(), { method: r.method(), headers: r.headers(), ...(data ? { body: new Uint8Array(data) } : {}) });
    const body = r.method() === "HEAD" ? undefined : Buffer.from(await res.arrayBuffer());
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), ...(body ? { body } : {}) });
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  await worker.evaluate((s) => chrome.storage.local.set({ "gonnakeepthis:remote-storage": s }), SETTINGS);
  const status = () => worker.evaluate(async () => (await chrome.storage.local.get("gonnakeepthis:sync-status"))["gonnakeepthis:sync-status"] as { state: string; message: string } | undefined);
  return { context, id, status };
}

async function unlockAndSync(b: Awaited<ReturnType<typeof browser>>, passphrase: string) {
  const page = await b.context.newPage();
  await page.goto(`chrome-extension://${b.id}/options.html#sync-settings`);
  const field = page.locator('#sync input[autocomplete="new-password"]');
  await field.fill(passphrase);
  await page.locator("#sync button.primary").click();
  await page.waitForFunction(() => {
    const s = document.querySelector("#sync .status");
    return s && !/Unlocking|Testing/.test(s.textContent ?? "");
  }, undefined, { timeout: 30_000 });
  return page;
}

async function waitForSync(b: Awaited<ReturnType<typeof browser>>) {
  for (let i = 0; i < 150; i++) {
    const s = await b.status();
    if (s && s.state !== "running") return s;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("sync did not finish");
}

const contexts: BrowserContext[] = [];
let failed = false;
try {
  // A: demo library, encrypted sync.
  const a = await browser();
  contexts.push(a.context);
  const library = await a.context.newPage();
  await library.goto(`chrome-extension://${a.id}/library.html`);
  await library.evaluate(seed, 10);
  await library.reload();
  await library.locator(".grid .card").nth(9).waitFor();
  await unlockAndSync(a, "correct horse battery");
  const doneA = await waitForSync(a);
  assert.equal(doneA.state, "ok", doneA.message);

  const keys = [...s3.objects.keys()];
  assert.ok(keys.includes("gonnakeepthis/keys.json"), "the key file is written");
  assert.ok(keys.filter((k) => k.includes("/files/")).length >= 10, "files are uploaded");
  for (const key of keys) {
    assert.doesNotMatch(key, /\/[0-9a-f]{64}$/, `file name hidden: ${key}`);
    if (key.endsWith("keys.json")) continue;
    const text = Buffer.from(s3.objects.get(key)!.body).toString("latin1");
    assert.doesNotMatch(text, /My cat thinks|"sarcasm"|\x89PNG|reddit\.com/, `${key} is ciphertext`);
  }

  // B: wrong passphrase refused, right one brings the library.
  const b = await browser();
  contexts.push(b.context);
  const wrong = await unlockAndSync(b, "not the passphrase");
  assert.match((await wrong.locator("#sync .status").first().textContent()) ?? "", /Wrong passphrase/);
  await unlockAndSync(b, "correct horse battery");
  const doneB = await waitForSync(b);
  assert.equal(doneB.state, "ok", doneB.message);
  const libB = await b.context.newPage();
  await libB.goto(`chrome-extension://${b.id}/library.html`);
  await libB.locator(".grid .card").nth(9).waitFor({ timeout: 15_000 });
  assert.equal(await libB.locator(".grid .card").count(), 10);
  console.log("sync e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  for (const c of contexts) await c.close();
}
process.exit(failed ? 1 : 0);

/** Runs in the library page: stores n small items, each file named by its real SHA-256. */
async function seed(n: number) {
  const db: IDBDatabase = await new Promise((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  for (let i = 0; i < n; i++) {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i]);
    const contentHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const at = new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
    const tx = db.transaction(["captures", "files"], "readwrite");
    tx.objectStore("files").put({ contentHash, file: new Blob([bytes], { type: "image/png" }) });
    tx.objectStore("captures").put({
      schemaVersion: 3,
      id: `item-${i}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      media: { mimeType: "image/png", byteSize: bytes.length, animated: false },
      source: { site: "reddit", permalink: `https://www.reddit.com/r/funny/comments/${i}/x/`, originalMediaUrl: `https://i.redd.it/${i}.png`, community: "funny", nsfw: false },
      context: { postTitle: `My cat thinks she runs the house ${i}`, replies: [] },
      sightings: [],
      user: { tags: ["sarcasm"], favourite: false },
      usage: { count: 0, recent: [] },
    });
    await new Promise((ok) => (tx.oncomplete = ok));
  }
  db.close();
}
