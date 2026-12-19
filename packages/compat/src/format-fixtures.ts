/**
 * Libraries in their other homes, written once by the build of the day and
 * then kept: an export zip, a pack zip, a bucket a sync wrote (plain and
 * end-to-end encrypted), and the settings file sync keeps next to it. Each
 * lives under a folder named after its format version, so the next version
 * of a format gets a folder of its own beside the old one.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { ObjectStore } from "@gonnakeepthis/core";
import { exportLibrary, exportPack } from "@gonnakeepthis/library";
import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import {
  EncryptedObjectStore,
  MemoryObjectStore,
  MemorySyncBaseStore,
  SETTINGS_VERSION,
  SYNC_VERSION,
  manifestKey,
  syncLibrary,
  unlockVault,
} from "@gonnakeepthis/sync";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { FIXTURES } from "./paths";

/** The passphrase of the encrypted fixture bucket. Not a secret: it guards test pictures. */
export const FIXTURE_PASSPHRASE = "compat fixture passphrase";
export const FIXTURE_PREFIX = "gonnakeepthis/";
const WHEN = new Date("2026-12-07T20:00:00.000Z");

/** The newest version's record fixtures, loaded into a fresh local library. */
export async function libraryOfNewestFixtures(name = "compat-make"): Promise<LocalStorageProvider> {
  const dir = join(FIXTURES, "captures");
  const names = readdirSync(dir).sort();
  const newest = names.map((n) => n.slice(0, 3)).sort().at(-1)!;
  const local = new LocalStorageProvider({ name, indexedDB: new IDBFactory(), IDBKeyRange });
  const { readCapture } = await import("@gonnakeepthis/core");
  for (const n of names.filter((f) => f.startsWith(newest))) {
    const outcome = readCapture(JSON.parse(readFileSync(join(dir, n), "utf8")));
    if (!outcome.ok) throw new Error(`${n} does not open`);
    const capture = outcome.capture;
    if (capture.media.stored === "file") await local.putFile(capture.contentHash, fixtureFile(capture.contentHash));
    await local.putCapture(capture);
  }
  return local;
}

export function fixtureFile(hash: string): Blob {
  const files = join(FIXTURES, "files");
  const name = readdirSync(files).find((f) => f.startsWith(hash));
  if (!name) throw new Error(`no fixture file for ${hash}`);
  return new Blob([readFileSync(join(files, name))]);
}

async function dumpStore(store: MemoryObjectStore, dir: string, made: string[]) {
  for (const [key, object] of store.objects) {
    const path = join(dir, key);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, new Uint8Array(await object.body.arrayBuffer()));
    made.push(relative(FIXTURES, path));
  }
}

/** Reads a dumped bucket back into an in-memory store. */
export function loadStore(dir: string): MemoryObjectStore {
  const store = new MemoryObjectStore();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else void store.put(relative(dir, p), new Blob([readFileSync(p)]));
    }
  };
  walk(dir);
  return store;
}

export async function makeFormatFixtures(made: string[]): Promise<void> {
  const exportDir = join(FIXTURES, "export-v1");
  if (!existsSync(exportDir)) {
    mkdirSync(exportDir, { recursive: true });
    const local = await libraryOfNewestFixtures("compat-export");
    const all = await exportLibrary(local, WHEN);
    writeFileSync(join(exportDir, "library.zip"), new Uint8Array(await all.zip.arrayBuffer()));
    const pack = await exportPack(local, ["fx-reddit-gif", "fx-import"], { name: "Compat pack", description: "Two pictures", author: "fixtures" }, WHEN);
    writeFileSync(join(exportDir, "pack.zip"), new Uint8Array(await pack.zip.arrayBuffer()));
    made.push("export-v1/library.zip", "export-v1/pack.zip");
  }

  const plainDir = join(FIXTURES, `sync-v${SYNC_VERSION}`, "plain");
  if (!existsSync(plainDir)) {
    const local = await libraryOfNewestFixtures("compat-plain");
    const remote = new MemoryObjectStore();
    await syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX, now: () => WHEN });
    await dumpStore(remote, plainDir, made);
  }

  const encryptedDir = join(FIXTURES, `sync-v${SYNC_VERSION}`, "encrypted");
  if (!existsSync(encryptedDir)) {
    const local = await libraryOfNewestFixtures("compat-encrypted");
    const inner = new MemoryObjectStore();
    const key = await unlockVault(inner, FIXTURE_PREFIX, FIXTURE_PASSPHRASE, { manifestKey: manifestKey(FIXTURE_PREFIX) });
    const remote: ObjectStore = new EncryptedObjectStore(inner, key);
    await syncLibrary({ local, remote, base: new MemorySyncBaseStore(), prefix: FIXTURE_PREFIX, now: () => WHEN });
    await dumpStore(inner, encryptedDir, made);
  }

  const settingsFile = join(FIXTURES, `settings-v${SETTINGS_VERSION}`, "settings.json");
  if (!existsSync(settingsFile)) {
    mkdirSync(dirname(settingsFile), { recursive: true });
    // As docs/formats.md describes it, with one of each kind of entry.
    const doc = {
      format: "gonnakeepthis-settings",
      version: 1,
      entries: {
        "saving.store": { v: "link", at: "2026-12-03T10:00:00.000Z", by: "Firefox on Mac" },
        "overlay.hidden.bluesky": { v: true, at: "2026-12-03T10:01:00.000Z", by: "Chrome on Mac" },
        "shortcut.open-picker@firefox/mac": { v: "Ctrl+Shift+Space", at: "2026-12-03T10:02:00.000Z" },
        "secret.ai.gemini": { at: "2026-12-03T10:03:00.000Z", gone: true },
        "ai.edit.prefer": { v: "gemini", at: "1970-01-01T00:00:00.000Z" },
      },
    };
    writeFileSync(settingsFile, `${JSON.stringify(doc, null, 2)}\n`);
    made.push(relative(FIXTURES, settingsFile));
  }
}
