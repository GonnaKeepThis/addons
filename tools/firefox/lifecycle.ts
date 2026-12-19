/**
 * What really happens to an extension's stored library in Firefox when the
 * add-on is removed and loaded again, when Firefox restarts, and when the
 * person clears cookies and site data. Run by hand on a Mac with Firefox:
 *
 *   tsx tools/firefox/lifecycle.ts                       (scenarios 1-3)
 *   SIGNED_XPI=/path/to/signed.xpi tsx tools/firefox/lifecycle.ts   (+ scenario 4)
 *
 * Every run uses fresh throwaway profiles; the person's own Firefox and its
 * data are never touched. Scenarios 1-3 use a tiny probe add-on written here
 * (an extension page that writes to storage.local and IndexedDB). Scenario 4
 * installs a signed build for real, then loads the current build as a
 * temporary add-on with the same id, the way `pnpm ff` does next to an
 * installed copy, removes it, and looks at what the installed copy kept.
 *
 * Scenarios 1 and 4 run twice: with Firefox's defaults, and with
 * extensions.webextensions.keepStorageOnUninstall + keepUuidOnUninstall on.
 *
 * Prints one line per scenario: what survived.
 *
 * Result on Firefox 161 (2026-12-09, signed 0.2.0.8071, same id then): with
 * the defaults, removing the temporary build wiped the INSTALLED copy's
 * storage.local and IndexedDB; with both keep prefs on, both survived. A
 * restart and "Clear cookies and site data" kept everything. Since then a
 * plain build has its own id (wxt.config.ts), so scenario 4 shows whether
 * that holds.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { Builder } from "selenium-webdriver";
import { Context, Options, ServiceBuilder, type Driver } from "selenium-webdriver/firefox.js";
import { builtExtension } from "../ext-dir";

const FIREFOX = process.env.FIREFOX ?? "/Applications/Firefox.app/Contents/MacOS/firefox";
const UUIDS = ["0c6f2a7e-5b1d-4e8a-9f3c-2d7b6a1e4c90", "5a1f7d2c-8e3b-4c6a-b0d9-1e2f3a4b5c6d"];
const KEEP = { "extensions.webextensions.keepStorageOnUninstall": true, "extensions.webextensions.keepUuidOnUninstall": true };
const PROBE_ID = "lifecycle-probe@gonnakeepthis.test";
const root = resolve(import.meta.dirname, "../..");
const scratch = mkdtempSync(join(tmpdir(), "gkt-lifecycle-"));

function probeXpi(): string {
  const files: Record<string, Uint8Array> = {
    "manifest.json": new TextEncoder().encode(
      JSON.stringify({
        manifest_version: 2,
        name: "Lifecycle probe",
        version: "1.0",
        permissions: ["storage", "unlimitedStorage"],
        browser_specific_settings: { gecko: { id: PROBE_ID } },
        background: { scripts: ["bg.js"] },
      }),
    ),
    "bg.js": new TextEncoder().encode("// nothing"),
    "probe.html": new TextEncoder().encode("<!doctype html><title>probe</title>"),
  };
  const path = join(scratch, "probe.xpi");
  writeFileSync(path, zipSync(files));
  return path;
}

function buildXpi(): { path: string; id: string } {
  const dir = builtExtension("firefox");
  if (!existsSync(join(dir, "manifest.json"))) execFileSync("pnpm", ["--filter", "@gonnakeepthis/extension", "build:firefox"], { cwd: root, stdio: "inherit" });
  const files: Record<string, Uint8Array> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files[relative(dir, p)] = readFileSync(p);
    }
  };
  walk(dir);
  const path = join(scratch, "build.xpi");
  writeFileSync(path, zipSync(files));
  const id = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).browser_specific_settings.gecko.id as string;
  return { path, id };
}

function xpiId(path: string): string {
  const manifest = unzipSync(readFileSync(path), { filter: (f) => f.name === "manifest.json" })["manifest.json"]!;
  return JSON.parse(new TextDecoder().decode(manifest)).browser_specific_settings.gecko.id as string;
}

async function launch(profile: string, ids: string[], prefs: Record<string, unknown> = {}): Promise<Driver> {
  const options = new Options().setBinary(FIREFOX);
  // Used in place (not copied by geckodriver), so a restart finds what the last run left.
  options.addArguments("-profile", profile);
  options.setPreference("extensions.webextensions.uuids", JSON.stringify(Object.fromEntries(ids.map((id, n) => [id, UUIDS[n]]))));
  for (const [k, v] of Object.entries(prefs)) options.setPreference(k, v as string);
  options.addArguments("-no-remote", "-new-instance");
  if (process.env.FIREFOX_HEADLESS !== "0") options.addArguments("-headless");
  const service = new ServiceBuilder().addArguments("--allow-system-access");
  return (await new Builder().forBrowser("firefox").setFirefoxOptions(options).setFirefoxService(service).build()) as Driver;
}

/**
 * The add-on's moz-extension address now. Without keepUuidOnUninstall,
 * Firefox drops the fixed one on removal and a reloaded add-on gets a new one.
 */
async function address(driver: Driver, id: string): Promise<string> {
  await driver.setContext(Context.CHROME);
  try {
    const uuids = (await driver.executeScript(`return Services.prefs.getStringPref("extensions.webextensions.uuids", "{}");`)) as string;
    const uuid = (JSON.parse(uuids) as Record<string, string>)[id];
    if (!uuid) throw new Error(`no address for ${id}`);
    return `moz-extension://${uuid}`;
  } finally {
    await driver.setContext(Context.CONTENT);
  }
}

/** Off the add-on's page first: removing an add-on under an open page of it discards the tab. */
const away = (driver: Driver) => driver.get("about:blank");
async function install(driver: Driver, xpi: string, temporary: boolean) {
  await away(driver);
  await driver.installAddon(xpi, temporary);
}
async function uninstall(driver: Driver, id: string) {
  await away(driver);
  await driver.uninstallAddon(id);
}

/** Writes a marker to storage.local and to IndexedDB, from an extension page. */
async function write(driver: Driver, id: string, page: string, marker: string) {
  await driver.get(`${await address(driver, id)}/${page}`);
  await driver.executeAsyncScript(
    `const [marker, done] = arguments;
     browser.storage.local.set({ lifecycleProbe: marker }).then(() => {
       const req = indexedDB.open("lifecycle-probe", 1);
       req.onupgradeneeded = () => req.result.createObjectStore("kv");
       req.onsuccess = () => { const tx = req.result.transaction("kv", "readwrite"); tx.objectStore("kv").put(marker, "m"); tx.oncomplete = () => done(true); };
       req.onerror = () => done(String(req.error));
     });`,
    marker,
  );
}

/** What is still there: [storage.local, IndexedDB]. */
async function read(driver: Driver, id: string, page: string): Promise<[string, string]> {
  await driver.get(`${await address(driver, id)}/${page}`);
  return (await driver.executeAsyncScript(
    `const done = arguments[0];
     browser.storage.local.get("lifecycleProbe").then((got) => {
       const req = indexedDB.open("lifecycle-probe", 1);
       req.onupgradeneeded = () => req.result.createObjectStore("kv");
       req.onsuccess = () => { const g = req.result.transaction("kv").objectStore("kv").get("m"); g.onsuccess = () => done([got.lifecycleProbe ?? "gone", g.result ?? "gone"]); };
       req.onerror = () => done([got.lifecycleProbe ?? "gone", "error " + req.error]);
     });`,
  )) as [string, string];
}

const freshProfile = (name: string) => mkdtempSync(join(scratch, `${name}-`));

const results: string[] = [];
const say = (line: string) => (results.push(line), console.log(line));

async function scenario(name: string, run: () => Promise<string>) {
  try {
    say(`${name}: ${await run()}`);
  } catch (error) {
    say(`${name}: could not run (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
  }
}

const probe = probeXpi();

for (const [label, prefs] of [["", {}], [" [keep prefs on]", KEEP]] as const) {
  await scenario(`1 temporary add-on removed, loaded again${label}`, async () => {
    const driver = await launch(freshProfile("p1"), [PROBE_ID], prefs);
    try {
      await install(driver, probe, true);
      await write(driver, PROBE_ID, "probe.html", "one");
      await uninstall(driver, PROBE_ID);
      await install(driver, probe, true);
      const [s, i] = await read(driver, PROBE_ID, "probe.html");
      return `storage.local ${s}, IndexedDB ${i}`;
    } finally {
      await driver.quit().catch(() => undefined);
    }
  });
}

await scenario("2 temporary add-on, Firefox restarted, loaded again", async () => {
  const profile = freshProfile("p2");
  let driver = await launch(profile, [PROBE_ID]);
  await install(driver, probe, true);
  await write(driver, PROBE_ID, "probe.html", "two");
  await driver.quit();
  driver = await launch(profile, [PROBE_ID]);
  try {
    await install(driver, probe, true);
    const [s, i] = await read(driver, PROBE_ID, "probe.html");
    return `storage.local ${s}, IndexedDB ${i}`;
  } finally {
    await driver.quit().catch(() => undefined);
  }
});

await scenario("3 'Clear cookies and site data' (everything, all time)", async () => {
  const driver = await launch(freshProfile("p3"), [PROBE_ID]);
  try {
    await install(driver, probe, true);
    await write(driver, PROBE_ID, "probe.html", "three");
    await driver.setContext(Context.CHROME);
    const how = (await driver.executeAsyncScript(
      `const done = arguments[0];
       const { Sanitizer } = ChromeUtils.importESModule("resource:///modules/Sanitizer.sys.mjs");
       const tryItems = async (items) => { await Sanitizer.sanitize(items, { ignoreTimespan: true }); return items.join("+"); };
       tryItems(["cookiesAndStorage"]).catch(() => tryItems(["cookies", "offlineApps"])).then(done, (e) => done("failed " + e));`,
    )) as string;
    await driver.setContext(Context.CONTENT);
    const [s, i] = await read(driver, PROBE_ID, "probe.html");
    return `(${how}) storage.local ${s}, IndexedDB ${i}`;
  } finally {
    await driver.quit().catch(() => undefined);
  }
});

const signed = process.env.SIGNED_XPI;
if (signed) {
  const build = buildXpi();
  const installedId = xpiId(signed);
  const same = build.id === installedId ? "the same id" : "its own id";
  for (const [label, prefs] of [["", {}], [" [keep prefs on]", KEEP]] as const) {
    await scenario(`4 installed build + temporary build with ${same}, temporary removed${label}`, async () => {
      const driver = await launch(freshProfile("p4"), [...new Set([installedId, build.id])], prefs);
      try {
        await install(driver, signed, false);
        await write(driver, installedId, "welcome.html", "installed");
        await install(driver, build.path, true);
        const during = await read(driver, installedId, "welcome.html");
        await uninstall(driver, build.id);
        await new Promise((ok) => setTimeout(ok, 2000));
        const after = await read(driver, installedId, "welcome.html");
        return `while the temporary one ran: storage.local ${during[0]}, IndexedDB ${during[1]}; after it went: storage.local ${after[0]}, IndexedDB ${after[1]}`;
      } finally {
        await driver.quit().catch(() => undefined);
      }
    });
  }
} else {
  say("4 installed build + temporary build: skipped (set SIGNED_XPI to a signed .xpi of the extension)");
}

rmSync(scratch, { recursive: true, force: true });
console.log(`\n${results.join("\n")}`);
