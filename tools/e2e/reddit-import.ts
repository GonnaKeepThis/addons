/**
 * End-to-end check of bringing in Reddit saved posts, against a pretend
 * reddit.com (routed in the browser): the welcome page asks Reddit nothing
 * until "Bring them in", which starts the import in the worker and opens the library's
 * import, which follows it to the end; the pictures land with their titles.
 * Then Reddit's data-request zip dropped on the import, and the import
 * with nobody signed in. Shots in both looks go to out/.
 *
 *   pnpm build && tsx tools/e2e/reddit-import.ts
 */
import { chromium, type BrowserContext } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { gradientPng } from "./support";
import { builtExtension } from "../ext-dir";

const out = join(import.meta.dirname, "out", "reddit-import");
mkdirSync(out, { recursive: true });
const extensionDir = builtExtension("chrome");
declare const chrome: {
  storage: { local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> } };
  runtime: { sendMessage(message: unknown): Promise<unknown> };
};

const post = (id: string, data: Record<string, unknown>) => ({
  kind: "t3",
  data: { id, name: `t3_${id}`, title: `pretend title ${id}`, subreddit: "reactiongifs", permalink: `/r/reactiongifs/comments/${id}/t/`, author: "op", ...data },
});
const listing = {
  kind: "Listing",
  data: {
    after: null,
    children: [
      post("a", { url: "https://i.redd.it/aaa.png", post_hint: "image" }),
      post("b", { title: "ceausescu waving", url: "https://i.redd.it/bbb.png", post_hint: "image" }),
      post("c", { is_self: true, selftext: "only words" }),
    ],
  },
};

async function launch(signedIn: boolean): Promise<{ context: BrowserContext; id: string }> {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1200, height: 860 },
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  const json = (body: unknown, status = 200) => ({ status, contentType: "application/json; charset=UTF-8", body: JSON.stringify(body) });
  await context.route("https://www.reddit.com/api/me.json**", (r) => r.fulfill(signedIn ? json({ name: "pretend_user" }) : json({ message: "Forbidden" }, 403)));
  await context.route("https://www.reddit.com/user/**", (r) => r.fulfill(json(listing)));
  await context.route("https://i.redd.it/aaa.png", (r) => r.fulfill({ status: 200, contentType: "image/png", body: gradientPng(220, 160) }));
  // One link's thread, for Reddit's data request.
  await context.route("https://www.reddit.com/r/reactiongifs/comments/zz1/**", (r) =>
    r.fulfill(json([{ kind: "Listing", data: { children: [post("zz1", { title: "older one from the export", url: "https://i.redd.it/zz1.png", post_hint: "image" })] } }, { kind: "Listing", data: { children: [] } }])),
  );
  await context.route("https://i.redd.it/zz1.png", (r) => r.fulfill({ status: 200, contentType: "image/png", body: gradientPng(180, 180) }));
  await context.route("https://i.redd.it/bbb.png", (r) => r.fulfill({ status: 200, contentType: "image/png", body: gradientPng(160, 200) }));
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return { context, id: new URL(worker.url()).host };
}

const setLook = (context: BrowserContext, look: string) =>
  context.serviceWorkers()[0]!.evaluate((l) => chrome.storage.local.set({ look: l }), look);

let failed = false;
const { context, id } = await launch(true);
try {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/welcome.html`);
  await page.getByRole("heading", { name: "Go keep something." }).waitFor();
  const card = page.locator(".bring-card").first();
  await card.getByRole("button", { name: "Bring them in" }).waitFor();
  for (const look of ["day", "night"]) {
    await setLook(context, look);
    await page.waitForFunction((l) => document.documentElement.dataset.theme === l, look);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(out, `welcome-${look}.png`), fullPage: true });
  }
  await setLook(context, "day");

  await card.getByRole("button", { name: "Bring them in" }).click();
  await page.waitForURL(/library\.html/);
  const panel = page.getByRole("dialog", { name: "Bring in your memes" });
  await panel.waitFor();
  await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, "done-day.png") });
  const text = await panel.innerText();
  assert.match(text, /2 new reactions in your library/);
  assert.match(text, /3 posts and comments read from u\/pretend_user, 1 had no picture/);
  assert.match(text, /From now on, what you save on Reddit comes in by itself/);
  await panel.getByRole("button", { name: "Done" }).click();

  // The pictures carry their post titles, so search finds them by words.
  await page.locator(".grid .card").nth(1).waitFor();
  assert.equal(await page.locator(".grid .card").count(), 2);
  await page.getByRole("searchbox").first().fill("ceausescu");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 1, undefined, { timeout: 5000 });

  // Reddit's data request: its zip of CSV files, dropped on the import. "a" came in already; "zz1" is older.
  const exportZip = join(mkdtempSync(join(tmpdir(), "gonnakeepthis-export-")), "export_pretend_user_20261208.zip");
  writeFileSync(
    exportZip,
    zipSync({
      "saved_posts.csv": strToU8("id,permalink\na,https://www.reddit.com/r/reactiongifs/comments/a/t/\nzz1,https://www.reddit.com/r/reactiongifs/comments/zz1/t/\n"),
      "comments.csv": strToU8("id,permalink,body\n"),
    }),
  );
  await page.goto(`chrome-extension://${id}/library.html#import`);
  const fromExport = page.getByRole("dialog", { name: "Bring in your memes" });
  await fromExport.locator("input[multiple]").setInputFiles(exportZip);
  await fromExport.getByRole("button", { name: "Done" }).waitFor({ timeout: 30_000 });
  const exportText = await fromExport.innerText();
  assert.match(exportText, /1 new reaction in your library/);
  assert.match(exportText, /1 already kept/);
  await fromExport.getByRole("button", { name: "Done" }).click();
  await page.locator(".grid .card").nth(2).waitFor();

  // Unkept by hand: the check for new saves never brings it back, a run by hand leaves it out and offers it back.
  await page.reload();
  await page.locator(".grid .card").nth(2).waitFor();
  await page.getByRole("searchbox").first().fill("ceausescu");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 1, undefined, { timeout: 5000 });
  const listed = page.locator(".grid .card").first();
  await listed.hover();
  await listed.getByRole("button", { name: "Unkeep" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 0, undefined, { timeout: 5000 });
  await page.getByRole("searchbox").first().fill("");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 2, undefined, { timeout: 5000 });
  const sw = context.serviceWorkers()[0]!;
  await sw.evaluate(async () => {
    const got = await chrome.storage.local.get("gonnakeepthis:reddit-follow");
    await chrome.storage.local.set({ "gonnakeepthis:reddit-follow": { ...(got["gonnakeepthis:reddit-follow"] as object), checkedAt: 0 } });
  });
  const followed = await page.evaluate(() => chrome.runtime.sendMessage({ type: "gonnakeepthis/reddit-follow" }));
  assert.deepEqual(followed, { ok: true, added: 0 }, `new saves check: ${JSON.stringify(followed)}`);
  await page.reload();
  await page.locator(".grid .card").nth(1).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".grid .card").count(), 2, "the unkept picture came back by itself");

  await page.goto(`chrome-extension://${id}/library.html#import`);
  const byHand = page.getByRole("dialog", { name: "Bring in your memes" });
  await byHand.getByText("u/pretend_user · signed in").waitFor({ timeout: 10_000 });
  await byHand.getByRole("button", { name: "Bring them in" }).click();
  await byHand.getByRole("button", { name: "Done" }).waitFor({ timeout: 30_000 });
  assert.match(await byHand.getByTestId("import-removed").innerText(), /1 picture you unkept earlier stayed out/);
  await page.screenshot({ path: join(out, "unkept-stayed-out-day.png") });
  await byHand.getByRole("button", { name: "Bring it back" }).click();
  await byHand.getByText(/1 new reaction in your library/).waitFor({ timeout: 30_000 });
  await byHand.getByRole("button", { name: "Done" }).click();
  await page.locator(".grid .card").nth(2).waitFor();

  // The import opened by hand, in the night look: the Reddit card above the drop zone.
  await setLook(context, "night");
  await page.goto(`chrome-extension://${id}/library.html#import`);
  const again = page.getByRole("dialog", { name: "Bring in your memes" });
  await again.getByText("u/pretend_user · signed in").waitFor({ timeout: 10_000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, "pick-night.png") });
  await setLook(context, "day");
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(out, "pick-day.png") });
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await context.close();
}

// Nobody signed in: the card says so and offers Reddit's sign-in.
if (!failed) {
  const signedOut = await launch(false);
  try {
    const page = await signedOut.context.newPage();
    await page.goto(`chrome-extension://${signedOut.id}/library.html#import`);
    const panel = page.getByRole("dialog", { name: "Bring in your memes" });
    await panel.getByText("Sign in to Reddit here first, then check again.").waitFor({ timeout: 10_000 });
    assert.equal(await panel.getByRole("link", { name: /Sign in to Reddit/ }).count(), 1);
    await page.screenshot({ path: join(out, "signed-out-day.png") });
  } catch (error) {
    failed = true;
    console.error(error);
  } finally {
    await signedOut.context.close();
  }
}

if (failed) process.exit(1);
console.log("reddit import e2e passed");
