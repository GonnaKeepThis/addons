import type { Capture } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanFolder,
  defaultUrlFor,
  type DirectoryLike,
  type DownloadDelta,
  type DownloadsApi,
  FOLDER_ACCESS_KEY,
  FOLDER_BUBBLE_ALARM,
  FOLDER_FILES_KEY,
  FOLDER_KEY,
  FOLDER_RECORDS_KEY,
  FolderMirror,
  type KeyValue,
  MASS_WAIT_MS,
  RECORDS_EVERY_MS,
  RECORDS_RETRY_MS,
  type UrlSource,
} from "./folder-mirror";
import { noteProblem } from "./problem-log";

vi.mock("./problem-log", () => ({ noteProblem: vi.fn(async () => undefined) }));
beforeEach(() => vi.mocked(noteProblem).mockClear());

/** storage.local over a plain object, taking one key or several like the browser's. */
const localOf = (values: Record<string, unknown>): KeyValue => ({
  get: async (keys) => Object.fromEntries([keys].flat().map((k) => [k, structuredClone(values[k])])),
  set: async (items) => void Object.assign(values, structuredClone(items)),
});
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const hash = (n: number) => n.toString(16).padStart(64, "0");
const capture = (id: string, h: string, extra: { stored?: "file" | "link"; title?: string; createdAt?: string } = {}) =>
  ({
    id,
    contentHash: h,
    media: { mimeType: "image/gif", stored: extra.stored ?? "file" },
    source: { community: "r/reactiongifs", originalMediaUrl: `https://i.redd.it/${id}.gif` },
    context: { postTitle: extra.title ?? `Picture ${id}`, replies: [] },
    sightings: [],
    createdAt: extra.createdAt ?? "2026-12-01T00:00:00.000Z",
  }) as unknown as Capture;

/** A downloads API that "writes" to a map, like a disk. */
class FakeDownloads implements DownloadsApi {
  disk = new Map<string, number>();
  items = new Map<number, { id: number; filename: string; state: string; exists: boolean; error?: string; bytesReceived?: number }>();
  calls: string[] = [];
  failNext: string | undefined;
  /** Every picture download fails with this. */
  failAll: string | undefined;
  /** library.json downloads fail with this. */
  failRecords: string | undefined;
  /** Downloads stay running until finish(). */
  manual = false;
  cancelled: number[] = [];
  /** download() itself refuses, as when the browser rejects the name. */
  throwNext: string | undefined;
  ui: boolean[] = [];
  /** Bubble switches and downloads, in order. */
  log: string[] = [];
  searches = 0;
  onDownload: ((filename: string) => void) | undefined;
  #next = 1;
  #listeners = new Set<(d: DownloadDelta) => void>();
  onChanged = { addListener: (l: (d: DownloadDelta) => void) => this.#listeners.add(l), removeListener: (l: (d: DownloadDelta) => void) => this.#listeners.delete(l) };

  /** library.json writes, kept apart so the picture checks below count pictures only. */
  records: string[] = [];
  async download({ filename }: { url: string; filename: string }) {
    if (this.throwNext) {
      const why = this.throwNext;
      this.throwNext = undefined;
      throw new Error(why);
    }
    this.log.push(`download ${filename.split("/").pop()}`);
    this.onDownload?.(filename);
    const id = this.#next++;
    if (filename.endsWith("/library.json")) {
      this.records.push(filename);
      const failed = this.failRecords;
      setTimeout(() => {
        for (const l of this.#listeners) l({ id, state: { current: failed ? "interrupted" : "complete" }, ...(failed ? { error: { current: failed } } : {}) });
      }, 1);
      return id;
    }
    this.calls.push(filename);
    const failed = this.failNext ?? this.failAll;
    this.failNext = undefined;
    this.items.set(id, { id, filename, state: "in_progress", exists: false });
    if (!this.manual) setTimeout(() => this.finish(id, failed), 1);
    return id;
  }
  finish(id: number, failed?: string) {
    const item = this.items.get(id)!;
    if (failed) Object.assign(item, { state: "interrupted", error: failed });
    else {
      Object.assign(item, { state: "complete", exists: true });
      this.disk.set(item.filename, id);
    }
    for (const l of this.#listeners) l({ id, state: { current: item.state }, ...(failed ? { error: { current: failed } } : {}) });
  }
  async cancel(id: number) {
    this.cancelled.push(id);
    Object.assign(this.items.get(id)!, { state: "interrupted", error: "USER_CANCELED" });
  }
  async search(query: { id: number } | { filenameRegex: string; exists?: boolean }) {
    this.searches++;
    for (const item of this.items.values()) if (item.state === "complete") item.exists = this.disk.get(item.filename) === item.id;
    if ("id" in query) {
      const item = this.items.get(query.id);
      return item ? [{ ...item }] : [];
    }
    const re = new RegExp(query.filenameRegex);
    return [...this.items.values()]
      .filter((i) => re.test(i.filename) && (query.exists === undefined || i.exists === query.exists))
      .reverse()
      .map((i) => ({ ...i }));
  }
  /** Firefox after a restart: the same downloads, numbered afresh (here: shifted by `by`), plus someone else's at the old numbers. */
  renumber(by: number) {
    const old = [...this.items.values()];
    this.items.clear();
    for (const item of old) {
      const id = item.id + by;
      this.items.set(id, { ...item, id });
      if (this.disk.get(item.filename) === item.id) this.disk.set(item.filename, id);
    }
    for (const item of old) {
      const filename = `Taxes/return-${item.id}.pdf`;
      this.items.set(item.id, { id: item.id, filename, state: "complete", exists: true });
      this.disk.set(filename, item.id);
    }
  }
  async removeFile(id: number) {
    const item = this.items.get(id)!;
    this.disk.delete(item.filename);
  }
  async erase({ id }: { id: number }) {
    this.items.delete(id);
  }
  async setUiOptions({ enabled }: { enabled: boolean }) {
    this.ui.push(enabled);
    this.log.push(enabled ? "bubble on" : "bubble off");
  }
}

function setup(settings: object = { enabled: true }, shown: number[] = []) {
  const storage = new MemoryStorage();
  const values: Record<string, unknown> = { [FOLDER_KEY]: settings };
  const downloads = new FakeDownloads();
  let clock = Date.parse("2026-12-01T12:00:00Z");
  const later: number[] = [];
  const alarms: string[] = [];
  const sources: UrlSource[] = [];
  const allowed = { downloads: true };
  const mirror = new FolderMirror({
    library: () => storage,
    downloads: () => (allowed.downloads ? downloads : undefined),
    local: localOf(values),
    urlFor: async (source) => (sources.push(source), { url: "blob:x", release: () => undefined }),
    now: () => new Date(clock),
    graceMs: 20_000,
    show: async (id) => void shown.push(id),
    later: (ms) => void later.push(ms),
    bubbleSettleMs: 5,
    alarms: { create: (name) => void alarms.push(`create ${name}`), clear: (name) => void alarms.push(`clear ${name}`) },
  });
  return { storage, downloads, mirror, values, later, alarms, sources, allowed, tick: (ms: number) => (clock += ms) };
}

/** A library of `n` pictures, each with a file. */
async function fill(storage: MemoryStorage, n: number) {
  for (let i = 1; i <= n; i++) {
    await storage.putCapture(capture(`p${i}`, hash(i)));
    await storage.putFile(hash(i), new Blob([`gif${i}`], { type: "image/gif" }));
  }
}

describe("FolderMirror", () => {
  it("writes each kept picture once, with a readable name, and skips link-only keeps", async () => {
    const { storage, downloads, mirror } = setup();
    await storage.putCapture(capture("a", hash(1), { title: "When the build passes" }));
    await storage.putFile(hash(1), new Blob(["gif"], { type: "image/gif" }));
    // Same picture kept twice: one file.
    await storage.putCapture(capture("b", hash(1)));
    await storage.putCapture(capture("c", hash(2), { stored: "link" }));

    const first = await mirror.run();
    expect(first).toMatchObject({ ran: true, written: 1, present: 0, linkOnly: 1, failed: 0 });
    expect(downloads.calls).toEqual([`GonnaKeepThis/r-reactiongifs-when-the-build-passes-${hash(1).slice(0, 8)}.gif`]);
    // The download bubble is off while its downloads run (the picture, library.json), and back on once they pause.
    await sleep(20);
    expect(downloads.ui).toEqual([false, true]);

    const again = await mirror.run();
    expect(again).toMatchObject({ written: 0, present: 1 });
    expect(downloads.calls).toHaveLength(1);
  });

  it("does nothing while switched off or without the downloads permission", async () => {
    const off = setup({ enabled: false });
    await off.storage.putCapture(capture("a", hash(1)));
    await off.storage.putFile(hash(1), new Blob(["gif"]));
    expect((await off.mirror.run()).ran).toBe(false);
    expect(off.downloads.calls).toEqual([]);

    const storage = new MemoryStorage();
    const mirror = new FolderMirror({ library: () => storage, downloads: () => undefined, local: { get: async () => ({ [FOLDER_KEY]: { enabled: true } }), set: async () => undefined } });
    expect((await mirror.run()).ran).toBe(false);
  });

  it("writes every file again when forced, and keeps one download per file in the browser's list", async () => {
    const { storage, downloads, mirror } = setup();
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await mirror.run();
    downloads.disk.clear(); // deleted in Finder
    // Found missing by the look at disk each pass takes, and written back.
    expect((await mirror.run()).written).toBe(1);
    expect((await mirror.run()).written).toBe(0);
    expect((await mirror.run({ force: true })).written).toBe(1);
    expect(downloads.disk.size).toBe(1);
    expect(downloads.items.size).toBe(1);
  });

  it("remembers a failed write and retries it when forced", async () => {
    const { storage, downloads, mirror, values } = setup();
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    downloads.failNext = "FILE_NO_SPACE";
    const failed = await mirror.run();
    expect(failed).toMatchObject({ written: 0, failed: 1 });
    expect(failed.errors[0]).toContain("FILE_NO_SPACE");
    expect((values[FOLDER_FILES_KEY] as Record<string, { failedAt?: string }>)[hash(1)]?.failedAt).toBeDefined();
    expect((await mirror.run()).written).toBe(0);
    expect((await mirror.run({ force: true })).written).toBe(1);
  });

  it("deletes the file of an unkept picture after the grace period, and keeps it on Undo", async () => {
    const { storage, downloads, mirror, tick } = setup();
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await storage.putCapture(capture("keep", hash(9)));
    await storage.putFile(hash(9), new Blob(["kept"]));
    await mirror.run();

    // Unkept, then undone within the grace period.
    await storage.deleteCapture("a");
    await mirror.run();
    tick(5_000);
    await storage.putCapture(capture("a", hash(1)));
    expect((await mirror.run()).removed).toBe(0);
    expect(downloads.disk.size).toBe(2);

    // Unkept for good.
    await storage.deleteCapture("a");
    expect((await mirror.run()).removed).toBe(0);
    tick(25_000);
    expect((await mirror.run()).removed).toBe(1);
    expect([...downloads.disk.keys()]).toEqual([expect.stringContaining(hash(9).slice(0, 8))]);
    expect(downloads.items.size).toBe(1);
  });

  it("leaves files alone when deleting is switched off", async () => {
    const { storage, downloads, mirror, tick } = setup({ enabled: true, deleteOnUnkeep: false });
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await mirror.run();
    await storage.deleteCapture("a");
    await mirror.run();
    tick(25_000);
    expect((await mirror.run()).removed).toBe(0);
    expect(downloads.disk.size).toBe(1);
  });
});

/** A picked folder: a map of names to contents. */
class FakeDir implements DirectoryLike {
  name = "Memes";
  disk = new Map<string, Blob>();
  records: Array<Blob | string> = [];
  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (name === "library.json") return { createWritable: async () => ({ write: async (b: Blob | string) => void this.records.push(b), close: async () => undefined }) };
    if (!options?.create && !this.disk.has(name)) throw new DOMException("missing", "NotFoundError");
    return {
      createWritable: async () => {
        let data: Blob | undefined;
        return { write: async (b: Blob | string) => void (data = b as Blob), close: async () => void this.disk.set(name, data!) };
      },
    };
  }
  async removeEntry(name: string) {
    if (!this.disk.delete(name)) throw new DOMException("missing", "NotFoundError");
  }
}

describe("FolderMirror into a picked folder", () => {
  const make = (dir: DirectoryLike | "no-access" | undefined, settings: object = { enabled: true, place: "directory", directoryName: "Memes" }) => {
    const storage = new MemoryStorage();
    const values: Record<string, unknown> = { [FOLDER_KEY]: settings };
    const downloads = new FakeDownloads();
    let clock = Date.parse("2026-12-01T12:00:00Z");
    const mirror = new FolderMirror({
      library: () => storage,
      downloads: () => downloads,
      directory: async () => dir,
      local: localOf(values),
      now: () => new Date(clock),
      graceMs: 20_000,
    });
    return { storage, downloads, mirror, values, tick: (ms: number) => (clock += ms) };
  };

  it("writes files straight into the folder, puts back a file deleted by hand, and deletes on unkeep", async () => {
    const dir = new FakeDir();
    const { storage, downloads, mirror, tick } = make(dir);
    await storage.putCapture(capture("a", hash(1), { title: "Nope" }));
    await storage.putFile(hash(1), new Blob(["gif"], { type: "image/gif" }));
    expect(await mirror.run()).toMatchObject({ ran: true, written: 1 });
    expect([...dir.disk.keys()]).toEqual([`r-reactiongifs-nope-${hash(1).slice(0, 8)}.gif`]);
    expect(downloads.calls).toEqual([]);

    expect(await mirror.run()).toMatchObject({ written: 0, present: 1 });
    dir.disk.clear();
    expect(await mirror.run()).toMatchObject({ written: 1 });

    await storage.putCapture(capture("b", hash(2), { title: "Stays" }));
    await storage.putFile(hash(2), new Blob(["gif2"], { type: "image/gif" }));
    await storage.deleteCapture("a");
    await mirror.run();
    tick(25_000);
    expect((await mirror.run()).removed).toBe(1);
    expect([...dir.disk.keys()]).toEqual([`r-reactiongifs-stays-${hash(2).slice(0, 8)}.gif`]);
  });

  it("waits for the user's OK when the browser asks again, and says so", async () => {
    const { storage, mirror, values } = make("no-access");
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    expect(await mirror.run()).toMatchObject({ ran: false, needsAccess: true });
    expect(values[FOLDER_ACCESS_KEY]).toBe(true);
  });

  it("starts the picked folder from scratch, leaving the Downloads copies alone", async () => {
    const { storage, downloads, mirror, values } = make(new FakeDir(), { enabled: true });
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await mirror.run();
    expect(downloads.disk.size).toBe(1);
    values[FOLDER_KEY] = { enabled: true, place: "directory" };
    expect(await mirror.run()).toMatchObject({ written: 1, removed: 0 });
    expect(downloads.disk.size).toBe(1);
  });
});

describe("cleanFolder", () => {
  it("keeps a folder inside Downloads with a name every system accepts", () => {
    expect(cleanFolder("GonnaKeepThis")).toBe("GonnaKeepThis");
    expect(cleanFolder("Memes/Reactions")).toBe("Memes/Reactions");
    expect(cleanFolder("../../etc")).toBe("etc");
    expect(cleanFolder("/abs/path")).toBe("abs/path");
    expect(cleanFolder("C:\\stuff")).toBe("C/stuff");
    expect(cleanFolder(" .hidden ")).toBe("hidden");
    expect(cleanFolder("what?*")).toBe("what");
    expect(cleanFolder("")).toBe("GonnaKeepThis");
  });
});

describe("FolderMirror and old download numbers", () => {
  it("never deletes another download that took an old number", async () => {
    const { storage, downloads, mirror, tick } = setup({ enabled: true, deleteOnUnkeep: true });
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await storage.putCapture(capture("b", hash(2)));
    await storage.putFile(hash(2), new Blob(["gif2"]));
    await mirror.run();
    const file = [...downloads.disk.keys()].find((name) => name.includes(hash(1).slice(0, 8)))!;
    downloads.renumber(100);
    await storage.deleteCapture("a");
    await mirror.run();
    tick(30_000);
    expect((await mirror.run()).removed).toBe(1);
    // The picture's own file went; the other download at its old number stays.
    expect(downloads.disk.has(file)).toBe(false);
    expect(downloads.disk.has("Taxes/return-1.pdf")).toBe(true);
  });

  it("shows the folder through a download that is really one of its files, or writes one again", async () => {
    const shown: number[] = [];
    const { storage, downloads, mirror } = setup({ enabled: true }, shown);
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await mirror.run();
    expect(await mirror.show()).toEqual({ ok: true });
    expect(shown).toEqual([1]);

    // After a restart: found again by its path, not by the old number.
    downloads.renumber(100);
    expect(await mirror.show()).toEqual({ ok: true });
    expect(shown.at(-1)).toBe(101);

    // The browser forgot every download: the newest picture is written again and shown.
    downloads.items.clear();
    const before = downloads.calls.length;
    expect(await mirror.show()).toEqual({ ok: true });
    expect(downloads.calls).toHaveLength(before + 1);
    expect(downloads.items.get(shown.at(-1)!)?.filename).toMatch(/^GonnaKeepThis\//);
  });

  it("shows one picture's file after a restart, writing just that one again if the browser forgot it", async () => {
    const shown: number[] = [];
    const { storage, downloads, mirror } = setup({ enabled: true }, shown);
    await storage.putCapture(capture("a", hash(1), { createdAt: "2026-12-01T00:00:00.000Z" }));
    await storage.putFile(hash(1), new Blob(["a"]));
    await storage.putCapture(capture("b", hash(2), { createdAt: "2026-12-02T00:00:00.000Z" }));
    await storage.putFile(hash(2), new Blob(["b"]));
    await mirror.run();
    downloads.renumber(100);
    expect(await mirror.show(hash(1))).toEqual({ ok: true });
    expect(downloads.items.get(shown.at(-1)!)?.filename).toContain(hash(1).slice(0, 8));
    downloads.items.clear();
    expect(await mirror.show(hash(1))).toEqual({ ok: true });
    expect(downloads.items.get(shown.at(-1)!)?.filename).toContain(hash(1).slice(0, 8));
  });

  it("says why it cannot show the folder", async () => {
    const empty = setup({ enabled: true });
    expect(await empty.mirror.show()).toEqual({ ok: false, why: "empty" });
    expect(await setup({ enabled: false }).mirror.show()).toEqual({ ok: false, why: "off" });
  });
});

describe("FolderMirror keeps the records too", () => {
  it("writes library.json with every record, again only when they changed, and calmly for small changes", async () => {
    const { storage, downloads, mirror, values, tick } = setup();
    const later: number[] = [];
    (mirror as unknown as { deps: { later: (ms: number) => void } }).deps.later = (ms) => void later.push(ms);
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    expect(await mirror.run()).toMatchObject({ written: 1, records: true });
    expect(downloads.records).toEqual(["GonnaKeepThis/library.json"]);
    expect(values[FOLDER_RECORDS_KEY]).toMatchObject({ name: "GonnaKeepThis/library.json", place: "downloads" });

    // Nothing changed: nothing written.
    expect((await mirror.run()).records).toBeUndefined();

    // A tag, no new picture: waits for the calm interval, and asks to run then.
    await storage.putCapture({ ...capture("a", hash(1)), user: { tags: ["yes"] } } as unknown as Capture);
    tick(60_000);
    expect((await mirror.run()).records).toBeUndefined();
    expect(later.at(-1)).toBeGreaterThan(RECORDS_EVERY_MS - 61_000);
    tick(RECORDS_EVERY_MS);
    expect((await mirror.run()).records).toBe(true);

    // A new picture: written with it, at once.
    await storage.putCapture(capture("b", hash(2)));
    await storage.putFile(hash(2), new Blob(["gif2"]));
    expect(await mirror.run()).toMatchObject({ written: 1, records: true });
    expect(downloads.records).toHaveLength(3);
  });

  it("an unkeep's grace period is not pushed back by the calm records wait", async () => {
    const { storage, mirror, tick } = setup();
    const later: number[] = [];
    (mirror as unknown as { deps: { later: (ms: number) => void } }).deps.later = (ms) => void later.push(ms);
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await storage.putCapture(capture("b", hash(2)));
    await storage.putFile(hash(2), new Blob(["gif2"]));
    await mirror.run();
    tick(1000);
    await storage.deleteCapture("b");
    await mirror.run();
    // The file waits its grace period, the records their calm interval: the next pass comes at the sooner.
    expect(later.at(-1)).toBeLessThan(60_000);
  });

  it("writes library.json into a picked folder, holding what an export holds", async () => {
    const dir = new FakeDir();
    const storage = new MemoryStorage();
    const values: Record<string, unknown> = { [FOLDER_KEY]: { enabled: true, place: "directory", directoryName: "Memes" } };
    const mirror = new FolderMirror({
      library: () => storage,
      downloads: () => undefined,
      directory: async () => dir,
      local: localOf(values),
    });
    await storage.putCapture(capture("a", hash(1)));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await mirror.run();
    const json = JSON.parse(dir.records[0] as string);
    expect(json).toMatchObject({ format: "gonnakeepthis-library", version: 1 });
    expect(json.captures.map((c: Capture) => c.id)).toEqual(["a"]);
  });
});

describe("FolderMirror at a large library", () => {
  /** setup() with every storage write and library read counted. */
  function counted(settings: object = { enabled: true }) {
    const made = setup(settings);
    const writes: string[] = [];
    const set = made.mirror["deps" as never] as { local: KeyValue };
    const plainSet = set.local.set;
    set.local.set = async (items) => {
      writes.push(...Object.keys(items));
      await plainSet(items);
    };
    const reads = { getFile: 0, listUnreadable: 0 };
    const getFile = made.storage.getFile.bind(made.storage);
    made.storage.getFile = async (h) => (reads.getFile++, getFile(h));
    const listUnreadable = made.storage.listUnreadable.bind(made.storage);
    made.storage.listUnreadable = async () => (reads.listUnreadable++, listUnreadable());
    return { ...made, writes, reads };
  }

  it("saves the list of written files in batches, so a pass cut short loses at most the last batch", async () => {
    const { storage, downloads, mirror, values, writes } = counted();
    await fill(storage, 250);
    let savedAt150 = -1;
    downloads.onDownload = () => {
      if (downloads.calls.length === 150) savedAt150 = Object.keys((values[FOLDER_FILES_KEY] as object | undefined) ?? {}).length;
    };
    expect(await mirror.run()).toMatchObject({ written: 250 });
    // 250 files, the list written 3 times (after 100, 200, and at the end), not 250.
    expect(writes.filter((k) => k === FOLDER_FILES_KEY)).toHaveLength(3);
    expect(Object.keys(values[FOLDER_FILES_KEY] as object)).toHaveLength(250);
    // Partway, the list already holds the files of every finished batch.
    expect(savedAt150).toBe(100);
  });

  it("an idle pass over 5,000 pictures reads no file, writes nothing and looks at only a few on disk", async () => {
    const { storage, downloads, mirror, values, writes, reads } = counted();
    await fill(storage, 5000);
    // Written by an earlier pass: the list as it was stored.
    values[FOLDER_FILES_KEY] = Object.fromEntries(
      Array.from({ length: 5000 }, (_, i) => {
        const name = `GonnaKeepThis/p${i + 1}.gif`;
        downloads.items.set(i + 1000, { id: i + 1000, filename: name, state: "complete", exists: true });
        downloads.disk.set(name, i + 1000);
        return [hash(i + 1), { name, downloadId: i + 1000, at: "2026-12-01T00:00:00.000Z" }];
      }),
    );
    expect(await mirror.run()).toMatchObject({ written: 0, present: 5000, records: true });
    writes.length = 0;
    reads.getFile = reads.listUnreadable = 0;
    downloads.searches = 0;
    downloads.ui.length = 0;
    const started = performance.now();
    expect(await mirror.run()).toMatchObject({ written: 0, present: 5000, removed: 0 });
    const took = performance.now() - started;
    expect(writes).toEqual([]);
    expect(reads).toEqual({ getFile: 0, listUnreadable: 0 });
    // One question to the downloads for the whole folder: each makes Chrome check every download's file.
    expect(downloads.searches).toBe(1);
    expect(downloads.ui).toEqual([]);
    expect(downloads.calls).toEqual([]);
    expect(took).toBeLessThan(2000);
  });

  it("finds the files deleted by hand with one search per pass, and writes them back", async () => {
    const { storage, downloads, mirror } = setup();
    (mirror["deps" as never] as { sampleSize: number }).sampleSize = 10;
    await fill(storage, 40);
    await mirror.run();
    const names = [...downloads.disk.keys()];
    for (const name of [names[3]!, names[17]!, names[33]!]) downloads.disk.delete(name);
    downloads.searches = 0;
    expect((await mirror.run()).written).toBe(3);
    expect(downloads.disk.size).toBe(40);
    // One for the folder; per file written, one right after its download started and one to drop its old download from the list.
    expect(downloads.searches).toBe(1 + 3 * 2);
  });

  it("asks a picked folder about only a few files per pass, and puts back what is gone", async () => {
    const dir = new FakeDir();
    let asked = 0;
    const getFileHandle = dir.getFileHandle.bind(dir);
    dir.getFileHandle = (name, options) => {
      if (!options?.create) asked++;
      return getFileHandle(name, options);
    };
    const storage = new MemoryStorage();
    const values: Record<string, unknown> = { [FOLDER_KEY]: { enabled: true, place: "directory", directoryName: "Memes" } };
    const mirror = new FolderMirror({
      library: () => storage,
      downloads: () => undefined,
      directory: async () => dir,
      local: localOf(values),
      sampleSize: 10,
    });
    await fill(storage, 50);
    await mirror.run();
    asked = 0;
    expect(await mirror.run()).toMatchObject({ written: 0, present: 50 });
    expect(asked).toBe(10);
    dir.disk.delete([...dir.disk.keys()][7]!);
    let back = 0;
    for (let pass = 0; pass < 5; pass++) back += (await mirror.run()).written;
    expect(back).toBe(1);
    expect(dir.disk.size).toBe(50);
  });

  it("hides the download bubble while its downloads run, without flicker, and shows it again after a failure", async () => {
    const { storage, downloads, mirror, alarms } = setup();
    await fill(storage, 2);
    await mirror.run();
    await sleep(20);
    // Off once for downloads in a row, on again once they pause: not on and off between every two files.
    expect(downloads.log).toEqual(["bubble off", expect.stringMatching(/^download /), expect.stringMatching(/^download /), "download library.json", "bubble on"]);
    // A worker stopped while it was off is woken a minute later to show it; once shown, that alarm goes.
    expect(alarms).toEqual([`create ${FOLDER_BUBBLE_ALARM}`, `clear ${FOLDER_BUBBLE_ALARM}`]);

    // A download that fails, and one the browser refuses outright: the bubble is back on after each.
    await storage.putCapture(capture("p3", hash(3)));
    await storage.putFile(hash(3), new Blob(["gif3"]));
    downloads.failNext = "FILE_FAILED";
    expect((await mirror.run()).failed).toBe(1);
    await sleep(20);
    expect(downloads.ui.at(-1)).toBe(true);
    await storage.putCapture(capture("p4", hash(4)));
    await storage.putFile(hash(4), new Blob(["gif4"]));
    downloads.throwNext = "Invalid filename";
    const refused = await mirror.run({ force: true });
    expect(refused.errors.join()).toContain("Invalid filename");
    await sleep(20);
    expect(downloads.ui.at(-1)).toBe(true);
    expect(downloads.ui.filter((on) => !on)).toHaveLength(downloads.ui.filter((on) => on).length);
  });
});

describe("FolderMirror when things change under it", () => {
  it("a folder chosen during a pass gets every file: the old pass stops, and what it wrote is not taken for the new folder's", async () => {
    const { storage, downloads, mirror, values } = setup();
    await fill(storage, 150);
    downloads.onDownload = () => {
      if (downloads.calls.length !== 30) return;
      // What the settings page and the worker's watcher do.
      values[FOLDER_KEY] = { enabled: true, folder: "New" };
      void mirror.forget();
    };
    const first = await mirror.run();
    expect(first.stopped).toBe("moved");
    expect(first.written).toBeLessThan(100);
    downloads.onDownload = undefined;
    expect(await mirror.run()).toMatchObject({ written: 150, present: 0 });
    expect([...downloads.disk.keys()].filter((name) => name.startsWith("New/"))).toHaveLength(150);
    expect(Object.values(values[FOLDER_FILES_KEY] as Record<string, { name: string }>).every((e) => e.name.startsWith("New/"))).toBe(true);
  });

  it("a file written to the folder used before counts as missing from this one, even if the list was not emptied", async () => {
    const { storage, downloads, mirror, values } = setup();
    await fill(storage, 1);
    await mirror.run();
    values[FOLDER_KEY] = { enabled: true, folder: "Elsewhere" };
    expect(await mirror.run()).toMatchObject({ written: 1, present: 0 });
    expect([...downloads.disk.keys()].filter((name) => name.startsWith("Elsewhere/"))).toHaveLength(1);
  });

  it("stops within a few files when switched off during a pass, and shows the download bubble at once", async () => {
    const { storage, downloads, mirror, values } = setup();
    await fill(storage, 40);
    downloads.onDownload = () => {
      if (downloads.calls.length === 3) values[FOLDER_KEY] = { enabled: false };
    };
    const result = await mirror.run();
    expect(result.stopped).toBe("off");
    expect(downloads.calls.length).toBeLessThanOrEqual(12);
    expect(downloads.ui.at(-1)).toBe(true);
    expect(noteProblem).not.toHaveBeenCalled();
  });

  it("stops when the downloads permission is taken back during a pass", async () => {
    const { storage, downloads, mirror, allowed } = setup();
    await fill(storage, 40);
    downloads.onDownload = () => {
      if (downloads.calls.length === 3) allowed.downloads = false;
    };
    expect((await mirror.run()).stopped).toBe("off");
    expect(downloads.calls.length).toBeLessThanOrEqual(12);
  });

  it("stops after ten failed writes in a row, with one line in the problem log", async () => {
    const { storage, downloads, mirror } = setup();
    await fill(storage, 40);
    downloads.failAll = "FILE_NO_SPACE";
    expect(await mirror.run()).toMatchObject({ stopped: "failing", failed: 10, written: 0 });
    expect(downloads.calls).toHaveLength(10);
    expect(noteProblem).toHaveBeenCalledTimes(1);
    expect(vi.mocked(noteProblem).mock.calls[0]![0].text).toContain("FILE_NO_SPACE");
  });

  it("writes a picture again under the name it has in the folder, leaving no second copy when its title changed", async () => {
    const { storage, downloads, mirror } = setup();
    await storage.putCapture(capture("a", hash(1), { title: "First title" }));
    await storage.putFile(hash(1), new Blob(["gif"]));
    await mirror.run();
    await storage.putCapture(capture("a", hash(1), { title: "A better title" }));
    expect((await mirror.run({ force: true })).written).toBe(1);
    expect(new Set(downloads.calls).size).toBe(1);
    expect([...downloads.disk.keys()]).toEqual([expect.stringContaining("first-title")]);
  });

  it("a library read empty for a while deletes no file and keeps library.json", async () => {
    const { storage, downloads, mirror, tick } = setup();
    await fill(storage, 10);
    await mirror.run();
    const list = storage.listCaptures.bind(storage);
    storage.listCaptures = async () => [];
    await mirror.run();
    tick(25_000);
    expect((await mirror.run()).removed).toBe(0);
    tick(3 * MASS_WAIT_MS);
    expect((await mirror.run()).removed).toBe(0);
    expect(downloads.disk.size).toBe(10);
    expect(downloads.records).toHaveLength(1);
    storage.listCaptures = list;
    expect(await mirror.run()).toMatchObject({ present: 10, written: 0, removed: 0 });
  });

  it("many files going at once wait ten minutes: a short read in between costs nothing, unkeeps that last are done after", async () => {
    const { storage, downloads, mirror, tick, later } = setup();
    await fill(storage, 10);
    await mirror.run();
    const list = storage.listCaptures.bind(storage);
    const short = async () => (await list()).slice(0, 3);
    storage.listCaptures = short;
    await mirror.run();
    tick(25_000);
    expect((await mirror.run()).removed).toBe(0);
    expect(later.at(-1)).toBeGreaterThan(5 * 60e3);
    // The library reads whole again: the marks go.
    storage.listCaptures = list;
    await mirror.run();
    storage.listCaptures = short;
    await mirror.run();
    tick(25_000);
    expect((await mirror.run()).removed).toBe(0);
    tick(MASS_WAIT_MS);
    expect((await mirror.run()).removed).toBe(7);
    expect(downloads.disk.size).toBe(3);
  });

  it("asks about a running download only now and then, and waits on while a large video is still arriving", async () => {
    vi.useFakeTimers();
    try {
      const { storage, downloads, mirror } = setup();
      await fill(storage, 1);
      downloads.manual = true;
      const pass = mirror.run();
      while (!downloads.calls.length) await vi.advanceTimersByTimeAsync(1);
      const id = [...downloads.items.keys()][0]!;
      const before = downloads.searches;
      // Five minutes, more than twice the two-minute wait, with bytes arriving all along.
      for (let s = 1; s <= 60; s++) {
        downloads.items.get(id)!.bytesReceived = s * 1e6;
        await vi.advanceTimersByTimeAsync(5000);
      }
      const searches = downloads.searches - before;
      downloads.finish(id);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pass).toMatchObject({ written: 1, failed: 0 });
      expect(searches).toBeLessThanOrEqual(30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a download that stopped arriving, before giving up on it", async () => {
    vi.useFakeTimers();
    try {
      const { storage, downloads, mirror } = setup();
      await fill(storage, 1);
      downloads.manual = true;
      const pass = mirror.run();
      await vi.advanceTimersByTimeAsync(200_000);
      const result = await pass;
      expect(result.errors.join()).toContain("did not finish");
      expect(downloads.cancelled).toEqual([...downloads.items.keys()]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tries a failed library.json again later", async () => {
    const { storage, downloads, mirror, later } = setup();
    await fill(storage, 1);
    downloads.failRecords = "FILE_FAILED";
    expect((await mirror.run()).records).toBeUndefined();
    expect(later).toContain(RECORDS_RETRY_MS);
  });

  it("hands library.json to the URL maker as its text, and a picture by its hash", async () => {
    const { storage, mirror, sources } = setup();
    await fill(storage, 1);
    await mirror.run();
    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatchObject({ contentHash: hash(1) });
    const text = sources[1] as { text: unknown; mimeType: string };
    expect(typeof text.text).toBe("string");
    expect(text).toMatchObject({ mimeType: "application/json" });
    expect(String(text.text)).toContain("gonnakeepthis-library");
  });

  it("makes no data: URL of a file over 20 MB", async () => {
    const original = URL.createObjectURL;
    (URL as { createObjectURL?: unknown }).createObjectURL = undefined;
    try {
      await expect(defaultUrlFor({ blob: new Blob([new Uint8Array(21 * 1024 * 1024)]) })).rejects.toThrow(/too large/);
      expect((await defaultUrlFor({ text: '{"a":1}', mimeType: "application/json" })).url).toMatch(/^data:application\/json/);
    } finally {
      URL.createObjectURL = original;
    }
  });

  it("a forced run asked for during a pass answers with the forced pass", async () => {
    const { storage, mirror } = setup();
    await fill(storage, 1);
    await mirror.run();
    const plain = mirror.run();
    const forced = mirror.run({ force: true });
    expect((await plain).written).toBe(0);
    expect((await forced).written).toBe(1);
  });

  it("keeps the bubble hidden through a long pass when its alarm comes, and shows it when the pass is over", async () => {
    const { storage, downloads, mirror, alarms } = setup();
    await fill(storage, 3);
    let during: Promise<void> | undefined;
    downloads.onDownload = () => {
      if (downloads.calls.length === 1) during = mirror.bubbleAlarm();
    };
    await mirror.run();
    await during;
    expect(downloads.ui).toEqual([false]);
    expect(alarms.filter((a) => a.startsWith("create"))).toHaveLength(2);
    await sleep(20);
    expect(downloads.ui).toEqual([false, true]);
  });
});
