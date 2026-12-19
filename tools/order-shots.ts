/**
 * Screenshots of the library's orders (Top with its sections, Most used,
 * Last used, dark Top) over a made-up library with a use history, and a
 * check that Top shows its four sections.
 *
 *   pnpm build && pnpm shots:order   (OUT=dir, default tools/e2e/out)
 */
import { MemoryStorage } from "../packages/core/src/testing";
import { exportLibrary } from "../packages/library/src/portable";
import { DEMO_SPECS, seedLibrary, type DemoSpec } from "../packages/library/src/seed";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { builtExtension } from "./ext-dir";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const extensionDir = builtExtension("chrome");
const shots = join(root, "store/screenshots");
const assets = join(root, "store/assets");
if (!existsSync(join(extensionDir, "manifest.json"))) {
  console.error("No Chrome build. Run pnpm build first.");
  process.exit(1);
}



const NOW = Date.now();
const tmp = await mkdtemp(join(tmpdir(), "gkt-shots-"));
// "chromium" is the new headless mode; the old one never starts the extension's worker.
const context = await chromium.launchPersistentContext(join(tmp, "profile"), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  colorScheme: "light",
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
// tsx keeps function names with a __name helper that page.evaluate code lacks.
await context.addInitScript("globalThis.__name = (f) => f;");
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const extensionId = new URL(worker.url()).host;
const url = (path: string) => `chrome-extension://${extensionId}/${path}`;

// ---- pictures -------------------------------------------------------------

const canvasPage = await context.newPage();
await canvasPage.setContent("<html><body></body></html>");

const PALETTE = ["#ff3d8b", "#ffd23f", "#5b8cff", "#c5f82a", "#9b6bff", "#ff8a3d", "#2ec4b6", "#ff5c66", "#7ad1ff", "#b4f0a8"];

/** A sticker-style face whose mood follows the spec, with a meme caption. */
async function draw(spec: DemoSpec, index: number): Promise<Blob> {
  const dataUrl = await canvasPage.evaluate(
    ({ label, colour, index }) => {
      const w = 480;
      // Square, so the grid's cover crop never cuts the caption.
      const h = 480;
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d")!;
      g.fillStyle = colour;
      g.fillRect(0, 0, w, h);
      // Halftone dots, comic-print style.
      g.fillStyle = "rgba(23,19,31,0.10)";
      for (let y = 0; y < h; y += 16) for (let x = (y / 16) % 2 ? 8 : 0; x < w; x += 16) {
        g.beginPath();
        g.arc(x, y, 2.6, 0, Math.PI * 2);
        g.fill();
      }
      const ink = "#17131f";
      const cx = w / 2;
      const cy = h / 2 - 34;
      const r = w * 0.27;
      g.fillStyle = ink;
      g.beginPath();
      g.arc(cx + 10, cy + 10, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff3c4";
      g.strokeStyle = ink;
      g.lineWidth = 10;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = ink;
      g.lineWidth = r * 0.1;
      g.lineCap = "round";
      const mood = index % 5;
      const eye = (x: number, y: number) => {
        if (mood === 2) {
          g.beginPath();
          g.moveTo(x - r * 0.14, y);
          g.lineTo(x + r * 0.14, y);
          g.stroke();
        } else {
          g.beginPath();
          g.ellipse(x, y, r * (mood === 3 ? 0.12 : 0.08), r * (mood === 3 ? 0.15 : 0.12), 0, 0, Math.PI * 2);
          g.fill();
        }
      };
      eye(cx - r * 0.35, cy - r * 0.18);
      eye(cx + r * 0.35, cy - r * 0.18);
      g.beginPath();
      if (mood === 0) {
        g.moveTo(cx - r * 0.45, cy + r * 0.18);
        g.arc(cx, cy + r * 0.18, r * 0.45, 0, Math.PI);
        g.closePath();
        g.fill();
      } else if (mood === 1) g.arc(cx, cy + r * 0.7, r * 0.38, 1.2 * Math.PI, 1.8 * Math.PI);
      else if (mood === 3) g.arc(cx, cy + r * 0.4, r * 0.16, 0, Math.PI * 2);
      else {
        g.moveTo(cx - r * 0.35, cy + r * 0.42);
        g.quadraticCurveTo(cx, cy + r * 0.3, cx + r * 0.38, cy + r * 0.22);
      }
      g.stroke();
      g.fillStyle = "#fff";
      g.strokeStyle = "#000";
      g.lineWidth = 9;
      g.lineJoin = "round";
      g.font = "900 50px Impact, 'Arial Black', sans-serif";
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      const text = label.toUpperCase();
      g.strokeText(text, cx, h - 36);
      g.fillText(text, cx, h - 36);
      return c.toDataURL("image/png");
    },
    { label: spec.label, colour: PALETTE[index % PALETTE.length]!, index },
  );
  return new Blob([Buffer.from(dataUrl.split(",")[1]!, "base64")], { type: "image/png" });
}
// ---- library order: Top's sections, Most used, Last used ------------------ ------------------------------------------------------
const OUT = process.env.OUT ?? join(root, "tools/e2e/out");
const DAY = 864e5;
const extra: DemoSpec[] = [
  { label: "bruh", colour: "#ff8a3d", community: "facepalm", postTitle: "Guy parks across four spots", parentText: "why", replies: [], tags: ["facepalm"] },
  { label: "ok boomer", colour: "#2ec4b6", community: "Romania", postTitle: "Pensionarii la coadă", parentText: "pe vremea mea", replies: [], tags: ["dismiss"] },
  { label: "mind blown", colour: "#9b6bff", community: "space", postTitle: "JWST new image", parentText: "how", replies: [], tags: ["awe"] },
  { label: "nope", colour: "#ff5c66", community: "spiders", postTitle: "Found this in my shoe", parentText: "burn the house", replies: [], tags: ["nope"] },
  { label: "same", colour: "#7ad1ff", community: "meirl", postTitle: "me at 3am", parentText: "relatable", replies: [], tags: ["relatable"] },
  { label: "popcorn", colour: "#ffd23f", community: "SubredditDrama", postTitle: "Mods vs users round 4", parentText: "here we go", replies: [], tags: ["drama"] },
  { label: "yikes", colour: "#b4f0a8", community: "AmItheAsshole", postTitle: "AITA for eating the cake", parentText: "YTA", replies: [], tags: ["cringe"] },
  { label: "cheers", colour: "#c5f82a", community: "berlin", postTitle: "Spree swimming season", parentText: "finally", replies: [], tags: ["celebration"] },
];
const specs: DemoSpec[] = [...DEMO_SPECS, ...extra].map(({ uses: _uses, ...s }) => ({ ...s, favourite: false }));
const storage = new MemoryStorage();
const seeded = await seedLibrary(storage, draw, specs, NOW);
// [createdDaysAgo, uses: days ago of each use]
const plan: Record<string, [number, number[]]> = {
  "sure jan": [60, [1, 3, 5, 9, 14, 20, 30]],
  "this is fine": [45, [0.2, 2, 4, 6, 12]],
  "slow clap": [30, [25, 28]],
  "popcorn": [20, [0.05]],
  "nope": [15, [7, 8, 10]],
  "same": [0.1, []],
  "cheers": [0.4, []],
};
let i = 0;
for (const c of seeded) {
  const spec = specs[i++]!;
  const [created, uses] = plan[spec.label] ?? [3 + i * 2, []];
  const at = (d: number) => new Date(NOW - d * DAY).toISOString();
  const recent = [...uses].sort((a, b) => b - a).map((d) => ({ at: at(d), site: "reddit" }));
  await storage.putCapture({
    ...c,
    createdAt: at(created),
    usage: { count: uses.length, ...(uses.length ? { lastUsedAt: at(Math.min(...uses)) } : {}), recent },
  });
}
const { zip } = await exportLibrary(storage, new Date(NOW));
const zipPath = join(tmp, "demo.zip");
await writeFile(zipPath, new Uint8Array(await zip.arrayBuffer()));

async function settle(p: Page) {
  await p.waitForLoadState("networkidle").catch(() => undefined);
  await p.evaluate(() => Promise.all([...document.images].map((img) => img.decode().catch(() => undefined))));
  await p.waitForTimeout(1500);
}
const page = await context.newPage();
await page.goto(url("library.html"));
await page.getByRole("button", { name: "Import your memes" }).click();
const panel = page.getByRole("dialog", { name: "Bring in your memes" });
await panel.locator("input[multiple]").setInputFiles(zipPath);
await panel.getByRole("button", { name: "Done" }).waitFor({ timeout: 20_000 });
await page.reload();
await page.getByText(`${seeded.length} kept`).waitFor();
await page.addStyleTag({ content: ".gk-toasts{display:none!important}" });
await settle(page);
const heads = await page.locator(".section-head h2").allInnerTexts();
if (heads.join("|") !== "Recent|Your go-tos|Just kept|Everything else") throw new Error(`sections: ${heads.join("|")}`);
await page.screenshot({ path: join(OUT, "order-top.png"), fullPage: true });
for (const [label, file] of [["Most used", "order-most-used"], ["Last used", "order-last-used"]] as const) {
  await page.locator(".order button", { hasText: label }).click();
  await settle(page);
  await page.screenshot({ path: join(OUT, `${file}.png`), fullPage: true });
}
await page.locator(".order button", { hasText: "Top" }).click();
await page.emulateMedia({ colorScheme: "dark" });
await settle(page);
await page.screenshot({ path: join(OUT, "order-top-dark.png"), fullPage: true });
await context.close();
