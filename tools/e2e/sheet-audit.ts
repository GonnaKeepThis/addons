/**
 * A report, not a check: opens every Control Center sheet in both looks and
 * lists what still wears the old look inside it: text under the type floor
 * (prose 15px, facts 12px), offset shadows, dashed edges outside the "leaves
 * this device" box, and filled grounds behind controls. Writes
 * tools/e2e/out/sheet-audit.txt.
 *
 *   pnpm build && pnpm exec tsx tools/e2e/sheet-audit.ts
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtExtension } from "../ext-dir";

declare const chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } };

const extensionDir = builtExtension("chrome");
const out = join(import.meta.dirname, "out");
mkdirSync(out, { recursive: true });

const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "gonnakeepthis-e2e-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1180, height: 900 },
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
const lines: string[] = [];
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  await context.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await context.route("**/*", (r) => (r.request().url().startsWith("chrome-extension://") ? r.continue() : r.fulfill({ status: 404, body: "" })));
  await worker.evaluate(() => chrome.storage.local.set({ aiEditSettings: { gemini: { apiKey: "AQ.e2e-not-a-real-key-0000000000" } } }));
  // AUDIT_STATE=bucket: sync on with your own storage (the seed from enter.ts; its address never answers).
  if (process.env.AUDIT_STATE === "bucket")
    await worker.evaluate(
      (s) => chrome.storage.local.set({ "gonnakeepthis:remote-storage": s }),
      { enabled: true, preset: "r2", endpoint: "https://nowhere.invalid", region: "auto", bucket: "memes", prefix: "gonnakeepthis/", accessKeyId: "a", secretAccessKey: "b", autoSyncMinutes: 0, pathStyle: true, encrypt: true, masterKey: "k" },
    );
  const page = await context.newPage();
  for (const look of ["day", "night"]) {
    await worker.evaluate((l) => chrome.storage.local.set({ look: l }), look);
    for (const hash of ["saving", "folder", "connect-sync", "devices", "sync-history", "buttons", "picker", "sites", "connect-ai", "ai", "look", "lab"]) {
      await page.goto(`chrome-extension://${id}/options.html#${hash}`);
      await page.reload();
      await page.locator(".cc-sheet > *").first().waitFor();
      await page.waitForTimeout(700);
      const found = await page.evaluate(() => {
        const res = new Set<string>();
        const sheet = document.querySelector(".cc-sheet")!;
        const name = (el: Element) => `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")}`;
        for (const el of sheet.querySelectorAll("*")) {
          if (!el.getClientRects().length) continue;
          const cs = getComputedStyle(el);
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 1);
          if (own) {
            const size = parseFloat(cs.fontSize);
            const facts = /Mono|monospace/.test(cs.fontFamily);
            if (size < (facts ? 12 : 15)) res.add(`small ${facts ? "facts" : "prose"} ${size}px ${name(el)} "${(el.textContent ?? "").trim().slice(0, 40)}"`);
          }
          if (/\d+px \d+px 0px/.test(cs.boxShadow) && !/0px 0px 0px/.test(cs.boxShadow)) res.add(`shadow ${cs.boxShadow} ${name(el)}`);
          if ([cs.borderTopStyle, cs.borderLeftStyle].includes("dashed") && !el.closest(".gk-leaves")) res.add(`dashed ${name(el)}`);
          const bg = cs.backgroundColor;
          if (bg !== "rgba(0, 0, 0, 0)" && !/^(button|input|select|textarea)$/i.test(el.tagName) && !el.closest("button, .gk-switch, .check")) res.add(`ground ${bg} ${name(el)}`);
        }
        return [...res];
      });
      for (const f of found) lines.push(`${look} #${hash}  ${f}`);
    }
  }
} finally {
  await context.close();
}
writeFileSync(join(out, `sheet-audit${process.env.AUDIT_STATE ? `-${process.env.AUDIT_STATE}` : ""}.txt`), lines.join("\n") + "\n");
console.log(`${lines.length} findings`);
