/**
 * End-to-end check of the Control Center in headless Chromium: every power is
 * a row (ten rows, or seven with the parked features out; three groups, fixed order), each opens one sheet holding
 * its old section, Esc closes it, old addresses (#folder, #ai, #diary) open the
 * sheet that holds them, the Buttons switch and the Look choice work in place,
 * and every setting is still one link away on the old page. Leaves screenshots
 * in both looks in tools/e2e/out/cc-*.png. No network.
 *
 *   pnpm build && pnpm e2e control-center
 */
import { chromium, type Page } from "playwright";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { isParked } from "./parked";
import { builtWithExtras } from "./suites";
import { builtExtension } from "../ext-dir";

declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void>; get(k: string): Promise<Record<string, unknown>>; remove(k: string | string[]): Promise<void> } };
  permissions: { contains(p: unknown): Promise<boolean> };
};

const extensionDir = builtExtension("chrome");
const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });
const shots = process.env.GONNAKEEPTHIS_SHOTS;

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1180, height: 820 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});

const fetched: string[] = [];
let failed = false;
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("chrome-extension://")) return route.continue();
    fetched.push(url);
    return route.fulfill({ status: 404, body: "" });
  });
  const local = (k: string) => worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key], k);
  const setLook = (look: string) => worker.evaluate((l) => chrome.storage.local.set({ look: l }), look);
  const base = `chrome-extension://${id}/options.html`;
  const shot = async (page: Page, name: string) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(shots ?? out, `${name}.png`) });
  };

  const page = await context.newPage();
  await page.goto(base);
  await page.getByRole("heading", { level: 1, name: "Control Center" }).waitFor();

  // Nine rows in three groups, in the ruled order, whatever is on or off.
  const groups = await page.locator(".cc-group").evaluateAll((gs) =>
    gs.map((g) => ({
      title: g.querySelector(".cc-group-title")?.textContent,
      rows: [...g.querySelectorAll(".gk-row-title")].map((t) => t.textContent),
    })),
  );
  // Rows a build's extras add may hide until they have something to show, as on this fresh device.
  const ROWS = ["Keeping", "Folder", "Sync", "Buttons", "Picker", "Sites", "AI", "Look", "Help"];
  assert.deepEqual(groups, [
    { title: "Your library", rows: ["Keeping", "Folder", "Sync"] },
    { title: "On pages", rows: ["Buttons", "Picker", "Sites"] },
    { title: "Extras", rows: ["AI", "Look", "Help"] },
  ]);
  // Every row has its line once loaded, and the pill says how things are.
  await page.locator(".cc-row.is-loading").first().waitFor({ state: "detached" });
  await page.locator(".cc-head .gk-pill").waitFor();
  const lines = await page.locator(".cc-row .gk-row-line").allTextContents();
  assert.equal(lines.length, ROWS.length);
  assert.ok(lines.every((l) => l.trim().length > 0), `every row has a status line: ${lines.join(" | ")}`);

  for (const look of ["night", "day"]) {
    await setLook(look);
    await page.waitForFunction((l) => document.documentElement.dataset.theme === l, look);
    await shot(page, `cc-${look}`);
  }

  // Each row opens one sheet named like the row; Esc closes it.
  for (const name of ROWS) {
    await page.locator(".cc-row .gk-row-open", { hasText: name }).first().click();
    const sheet = page.getByRole("dialog", { name });
    await sheet.waitFor();
    // Its section, once its settings have loaded.
    await sheet.locator(".cc-sheet > :is(section, div, button)").first().waitFor();
    if (["Folder", "AI", "Help", "Look"].includes(name)) {
      for (const look of ["day", "night"]) {
        await setLook(look);
        await page.waitForFunction((l) => document.documentElement.dataset.theme === l, look);
        await shot(page, `cc-sheet-${name.toLowerCase()}-${look}`);
      }
    }
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
  }

  // Old addresses open the sheet that holds them.
  for (const [hash, name, inside] of [
    ["folder", "Folder", "#folder"],
    ["ai", "AI", "#ai"],
    ["diary", "Help", isParked("diary") ? "#check" : "#diary"],
    // Sites stays with Bluesky parked: YouTube is there (daily builds).
    ["sites", "Sites", "#sites"],
    ["buttons", "Buttons", "#buttons"],
  ] as const) {
    await page.goto(`${base}#${hash}`);
    const sheet = page.getByRole("dialog", { name });
    await sheet.waitFor();
    await sheet.locator(inside).waitFor();
  }

  // AI with a tagging key and a picture key: one card each, alike (name, key, what it does, what goes where, Remove).
  await worker.evaluate(() =>
    chrome.storage.local.set({
      aiEditSettings: {
        gemini: { apiKey: "AQ.e2e-not-a-real-key-0000000000" },
      },
      aiSettings: {
        provider: "anthropic",
        anthropic: {
          apiKey: "sk-ant-e2e-not-a-real-key-00000000",
          model: "claude-sonnet-5-5",
        },
        autoEnrich: true,
      },
    }),
  );
  await page.goto(`${base}#connect-ai`);
  const ai = page.getByRole("dialog", { name: "AI" });
  await ai.locator(".ai-row", { hasText: "Google Gemini" }).waitFor();
  // This browser hasn't allowed reaching Anthropic: its own card says so and carries the fix (no second card about it).
  const claude = ai.locator(".ai-row", { hasText: "Anthropic" });
  await claude
    .getByRole("button", { name: "Allow it on this device" })
    .waitFor();
  assert.equal(
    await ai.locator(".not-here").count(),
    0,
    "the fix lives on the provider's card",
  );
  for (const look of ["day", "night"]) {
    await setLook(look);
    await page.waitForFunction(
      (l) => document.documentElement.dataset.theme === l,
      look,
    );
    await shot(page, `cc-sheet-ai-allow-${look}`);
  }
  await page.keyboard.press("Escape");

  // Allowed (the browser's answer, stood in for): every provider the same card, the tagging one first with its model.
  const allowed = await context.newPage();
  await allowed.addInitScript(() => {
    chrome.permissions.contains = async () => true;
  });
  await allowed.setViewportSize(
    page.viewportSize() ?? { width: 1280, height: 900 },
  );
  await allowed.goto(`${base}#connect-ai`);
  const ready = allowed.getByRole("dialog", { name: "AI" });
  await ready
    .locator(".ai-row", { hasText: "Anthropic" })
    .getByText("Claude Sonnet 5.5", { exact: false })
    .waitFor();
  assert.deepEqual(await ready.locator(".ai-row-head b").allInnerTexts(), [
    "Anthropic",
    "Google Gemini",
  ]);
  assert.equal(
    await ready.getByText(/^Tagging: /).count(),
    0,
    "no stray tagging sentence beside the cards",
  );
  for (const card of await ready.locator(".ai-row").all()) {
    await card.getByRole("button", { name: /Remove/ }).waitFor();
    await card.locator(".ai-row-does").waitFor();
    await card.getByTestId("leaves").waitFor();
  }
  await ready
    .locator(".ai-row", { hasText: "Anthropic" })
    .getByRole("button", { name: "Turn tagging off" })
    .waitFor();
  for (const look of ["day", "night"]) {
    await setLook(look);
    await allowed.waitForFunction(
      (l) => document.documentElement.dataset.theme === l,
      look,
    );
    await shot(allowed, `cc-sheet-ai-key-${look}`);
  }
  // Keys can travel (an encrypted library with settings along): each card carries its "where it lives" pill,
  // pinned at the same spot on every card however long the card's left side, down to a narrow sheet.
  await worker.evaluate(() =>
    chrome.storage.local.set({ "gonnakeepthis:remote-storage": { enabled: true, settingsSync: true, encrypt: true, masterKey: "e2e-not-a-real-key" } }),
  );
  for (const width of [1280, 420]) {
    await allowed.setViewportSize({ width, height: 900 });
    await allowed.reload();
    await ready.locator(".ai-row .key-scope").first().waitFor();
    const spots = await ready.locator(".ai-row").evaluateAll((cards) =>
      cards.map((c) => {
        const box = c.getBoundingClientRect();
        const pill = c.querySelector(".ai-row-head .key-scope")!.getBoundingClientRect();
        return { top: Math.round(pill.top - box.top), right: Math.round(box.right - pill.right) };
      }),
    );
    assert.equal(spots.length, 2);
    assert.deepEqual(spots[0], spots[1], `the pill sits at the same spot on every card at ${width}px: ${JSON.stringify(spots)}`);
    await shot(allowed, `cc-sheet-ai-pills-${width}`);
  }
  await allowed.close();
  await worker.evaluate(() => chrome.storage.local.remove(["aiEditSettings", "aiSettings", "gonnakeepthis:remote-storage"]));

  // Help: the diary first (unless parked), then Check everything (it runs by itself), then Report a problem.
  await worker.evaluate(() =>
    chrome.storage.local.set({
      "gonnakeepthis:problems": [{ at: new Date().toISOString(), where: "folder", text: "write failed: NotAllowedError", n: 3 }],
      "gonnakeepthis:folder": { enabled: true, place: "directory", directoryName: "Ana's secret memes" },
    }),
  );
  await page.goto(`${base}#lab`);
  const lab = page.getByRole("dialog", { name: "Help" });
  if (isParked("diary")) assert.equal(await lab.locator("#diary").count(), 0, "no diary while it is parked");
  else await lab.locator("#diary").waitFor();
  await lab.locator(".self-check li").first().waitFor();
  await lab.getByRole("button", { name: "Check again" }).waitFor();
  // The person sends the report themselves: Copy report, or Email it with it written out. A build's
  // extras may send it on Send instead; their own checks cover that.
  const extrasSend = builtWithExtras();
  const copyButton = lab.getByRole("button", { name: extrasSend ? "Copy" : "Copy report", exact: true });
  if (!extrasSend) assert.equal(await copyButton.isDisabled(), true, "nothing to copy before they write");
  await lab.getByLabel("What happened?").fill("Enter did nothing in the picker.");
  await lab.locator(".report-in summary").click();
  const reportShown = (await lab.locator(".report-text").textContent()) ?? "";
  assert.match(reportShown, /^What happened:\nEnter did nothing in the picker\./);
  assert.match(reportShown, /folder: write failed: NotAllowedError \(3×\)/);
  assert.ok(!reportShown.includes("Ana's secret memes"), "the folder's name stays out");
  await shot(page, "cc-sheet-help-report");
  if (!extrasSend) {
    const mail = await lab.getByRole("link", { name: "Email it" }).getAttribute("href");
    assert.ok(mail?.startsWith("mailto:support@gonnakeepthis.dev?"), `a mail to support: ${mail}`);
    assert.equal(new URL(mail!).searchParams.get("body"), reportShown, "the mail holds what was shown");
  }
  await copyButton.click();
  await lab.getByRole("status").filter({ hasText: /Copied\.|Copying was refused/ }).waitFor();
  await worker.evaluate(() => chrome.storage.local.remove(["gonnakeepthis:problems", "gonnakeepthis:folder"]));
  await page.keyboard.press("Escape");

  // Buttons: one switch, in place.
  await page.goto(base);
  const buttons = page.locator('.cc-row[data-row="buttons"]');
  await buttons.getByRole("checkbox").uncheck();
  await page.waitForFunction(async () => ((await chrome.storage.local.get("gonnakeepthis:overlay"))["gonnakeepthis:overlay"] as { enabled?: boolean } | undefined)?.enabled === false);
  await buttons.locator(".gk-row-line", { hasText: "Off" }).waitFor();
  await buttons.getByRole("checkbox").check();
  await buttons.locator(".gk-row-line", { hasText: "On" }).waitFor();

  // Look: three choices, in place.
  await page.locator('.cc-row[data-row="look"]').getByRole("radio", { name: "Day" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "day");
  // The page shows the look at once; the stored setting follows when its write's turn comes.
  for (let i = 0; i < 50 && (await local("look")) !== "day"; i++) await page.waitForTimeout(100);
  assert.equal(await local("look"), "day");
  await page.locator('.cc-row[data-row="look"]').getByRole("radio", { name: "Night" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "night");

  // Every sync setting is in the Sync sheet, one step in; the old one-page settings are gone.
  await page.goto(`${base}?page=all#sync-settings`);
  const syncSettings = page.getByRole("dialog", { name: "Sync" });
  await syncSettings.locator("#sync").waitFor();
  assert.equal(await page.locator("nav.side").count(), 0, "an old ?page=all address opens the Control Center");
  await syncSettings.getByRole("button", { name: "← Sync" }).click();
  await syncSettings.locator(".sync-sheet").waitFor();
  assert.equal(await page.getByTestId("all-settings").count(), 0, "no link to a second settings page");

  assert.deepEqual(fetched, [], "no network");
  console.log("control-center: ok");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await context.close();
}
process.exit(failed ? 1 : 0);
