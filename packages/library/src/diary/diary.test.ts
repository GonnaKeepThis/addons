import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { describe, expect, it } from "vitest";
import { seedLibrary } from "../seed";
import { librarySnapshot, matchedFields, situationOf, templateDistance } from "./derive";
import { cleanProblem, ContentDiaryEvent, DiaryEvent, editorFeatures, hostOf, LIFECYCLE_REPEAT_MS, repeatsLifecycle } from "./events";
import { diaryReport } from "./report";
import { SEED_TEMPLATE_HASHES } from "./templates";

const NOW = new Date("2026-11-28T10:00:00.000Z");
const render = async (_: unknown, i: number) => new Blob([new Uint8Array([i, i + 1, i + 2])], { type: "image/png" });
const at = (min: number) => new Date(NOW.getTime() + min * 60e3).toISOString();

describe("diary events", () => {
  it("accepts the shapes it promises and refuses unknown kinds and stray text", () => {
    expect(DiaryEvent.safeParse({ at: at(0), kind: "keep", via: "button", site: "reddit", from: "comment", result: "saved" }).success).toBe(true);
    expect(DiaryEvent.safeParse({ at: at(0), kind: "nope" }).success).toBe(false);
    // A page may only write its picker sessions and problems.
    expect(ContentDiaryEvent.safeParse({ at: at(0), kind: "keep", via: "button", site: "x", from: "page", result: "saved" }).success).toBe(false);
    expect(ContentDiaryEvent.safeParse({ at: at(0), kind: "problem", where: "picker", what: "x".repeat(161) }).success).toBe(false);
  });

  it("strips addresses and file names from problem texts", () => {
    expect(cleanProblem("download failed for https://i.redd.it/abc.gif?x=1 (cat.png)")).toBe("download failed for <address> (<file>)");
    expect(hostOf("https://www.reddit.com/r/x")).toBe("reddit.com");
    expect(hostOf("not a url")).toBeUndefined();
    // An extension page's host is the install's random id: never written.
    expect(hostOf("moz-extension://d6ba216b-a812-448c-be44-4debe2f0a77e/library.html")).toBe("extension");
    expect(hostOf("chrome-extension://abcdefghijklmnop/popup.html")).toBe("extension");
    expect(hostOf("about:blank")).toBeUndefined();
    expect(hostOf("file:///Users/someone/meme.png")).toBeUndefined();
  });

  it("accepts the popup and sidebar, sync arrivals, editor and AI events", () => {
    const ok = (e: object) => expect(DiaryEvent.safeParse({ at: at(0), ...e }).success, JSON.stringify(e)).toBe(true);
    const bad = (e: object) => expect(DiaryEvent.safeParse({ at: at(0), ...e }).success, JSON.stringify(e)).toBe(false);
    ok({ kind: "finder", surface: "popup", phase: "open", host: "reddit.com" });
    ok({ kind: "finder", surface: "sidebar", phase: "close", ms: 5000, searches: 2, typed: true, words: 1, picks: 1 });
    bad({ kind: "finder", surface: "library", phase: "open" });
    ok({ kind: "pick", from: "popup", action: "link", typed: false, words: 0, matched: [], item: { ageDays: 0, uses: 0, media: "gif", site: "reddit", tagged: false, ai: false, favourite: false } });
    ok({ kind: "arrived", by: "sync", count: 37, removed: 2 });
    bad({ kind: "arrived", by: "sync", count: -1 });
    ok({ kind: "keep", via: "maker", site: "reddit", from: "post", result: "saved" });
    ok({ kind: "keep", via: "ai-edit", site: "reddit", from: "page", result: "saved" });
    ok({ kind: "editor", action: "open", from: "item", media: "video" });
    ok({ kind: "editor", action: "made", format: "gif", features: ["trim", "captions", "moving-crop"], result: "saved" });
    bad({ kind: "editor", action: "made", features: ["something-new"] });
    ok({ kind: "editor", action: "ai", tool: "erase-text", provider: "gemini", result: "done", costUsd: 0.039, ms: 8000 });
    ok({ kind: "editor", action: "ai", tool: "translate", provider: "browser", result: "failed", problem: "no model" });
    ok({ kind: "switch", what: "sync", on: true, value: "elsewhere" });
    ok({ kind: "switch", what: "folder-copy", on: false });
    ok({ kind: "library", action: "ai-tag", count: 3, value: "all" });
  });

  it("takes the names a build's extras record under, and entries they wrote earlier, but never text", () => {
    const ok = (e: object) => expect(DiaryEvent.safeParse({ at: at(0), ...e }).success, JSON.stringify(e)).toBe(true);
    const bad = (e: object) => expect(DiaryEvent.safeParse({ at: at(0), ...e }).success, JSON.stringify(e)).toBe(false);
    ok({ kind: "library", action: "shelf-add" });
    ok({ kind: "library", action: "add-to-pack" });
    ok({ kind: "problem", where: "shelves", what: "x" });
    ok({ kind: "problem", where: "packs", what: "x" });
    bad({ kind: "library", action: "Searched for cats" });
    bad({ kind: "problem", where: "a place with words", what: "x" });
  });

  it("treats a reload burst of the same lifecycle event as one", () => {
    const last = { at: at(0), kind: "lifecycle", what: "update", version: "0.2.0", installType: "development", browser: "chrome", items: 45 };
    const next = { what: "update", version: "0.2.0", installType: "development", browser: "chrome", items: 45 };
    const later = (ms: number) => new Date(Date.parse(at(0)) + ms);
    expect(repeatsLifecycle(last, next, later(4000))).toBe(true);
    expect(repeatsLifecycle(last, next, later(LIFECYCLE_REPEAT_MS + 1))).toBe(false);
    // Anything that changed is news: the version, the library size, the kind of event.
    expect(repeatsLifecycle(last, { ...next, version: "0.2.1" }, later(4000))).toBe(false);
    expect(repeatsLifecycle(last, { ...next, items: 44 }, later(4000))).toBe(false);
    expect(repeatsLifecycle(last, { ...next, what: "startup" }, later(4000))).toBe(false);
    expect(repeatsLifecycle(undefined, next, later(4000))).toBe(false);
  });

  it("names the editor features a recipe used", () => {
    const plain = { startMs: 0, endMs: 3000, speed: 1, direction: "forward", plays: 0, captions: [], stickers: [], format: "gif" };
    expect(editorFeatures(plain, 3000)).toEqual([]);
    expect(
      editorFeatures(
        { ...plain, startMs: 500, captions: [{ text: "when the build passes" }, { text: " " }], stickers: [{}], cropKeys: [{}, {}], areas: [{}], speed: 2, direction: "boomerang", plays: 1 },
        3000,
      ),
    ).toEqual(["trim", "captions", "stickers", "moving-crop", "hide", "speed", "boomerang", "once"]);
    // A still has no time: only what can be done to a picture counts.
    expect(editorFeatures({ ...plain, format: "image", endMs: 0, crop: { x: 0, y: 0, w: 1, h: 0.5 }, erase: [{}], speed: 2 }, 0)).toEqual(["crop", "erase"]);
  });
});

describe("diary derived values", () => {
  it("measures the distance to the nearest seed template", () => {
    const [, , hashes] = SEED_TEMPLATE_HASHES[0]!;
    expect(templateDistance(hashes[0])).toBe(0);
    expect(templateDistance(undefined)).toBeUndefined();
    expect(templateDistance("nothex")).toBeUndefined();
  });

  it("says which fields held the search words, without keeping them", async () => {
    const storage = new MemoryStorage();
    const [first] = await seedLibrary(storage, render, undefined, NOW.getTime());
    const c = { ...first!, user: { ...first!.user, tags: ["facepalm"] }, context: { ...first!.context, postTitle: "Monday again", replies: [] } };
    expect(matchedFields(c, "face")).toEqual(["user-tag"]);
    expect(matchedFields(c, "monday")).toEqual(["title"]);
    expect(matchedFields(c, "")).toEqual([]);
    expect(matchedFields(c, "zebra")).toEqual([]);
  });

  it("reads a comment as a situation name only", () => {
    expect(situationOf(undefined)).toBeUndefined();
    expect(typeof (situationOf("lol this is hilarious") ?? "")).toBe("string");
  });

  it("snapshots the library's shape", async () => {
    const storage = new MemoryStorage();
    const captures = await seedLibrary(storage, render, undefined, NOW.getTime());
    const s = librarySnapshot(captures, NOW);
    expect(s.items).toBe(captures.length);
    expect(s.stills + s.gifs + s.videos).toBe(captures.length);
    expect(DiaryEvent.safeParse(s).success).toBe(true);
  });
});

describe("diaryReport", () => {
  it("adds up keeps, picker sessions, uses and problems", () => {
    const item = { ageDays: 3, uses: 1, media: "still", site: "reddit", tagged: true, ai: false, favourite: false } as const;
    const events = [
      { at: at(0), kind: "keep", via: "button", site: "reddit", from: "comment", result: "saved" },
      { at: at(1), kind: "keep", via: "menu", site: "example.com", from: "page", result: "failed", problem: "nope" },
      { at: at(2), kind: "picker", composer: "site", insertable: true, replyTo: true, suggested: true, total: 10, searches: 1, typed: false, words: 0, ms: 2000, outcome: "inserted", rank: 1, host: "reddit.com" },
      { at: at(3), kind: "picker", composer: "generic", insertable: false, replyTo: false, suggested: false, total: 10, searches: 4, typed: true, words: 1, ms: 6000, outcome: "copied", rank: 3 },
      { at: at(4), kind: "picker", composer: "none", insertable: false, replyTo: false, suggested: false, total: 10, searches: 1, typed: false, words: 0, ms: 900, outcome: "escaped" },
      { at: at(5), kind: "pick", from: "picker", action: "copied", typed: true, words: 1, matched: ["user-tag", "title"], item },
      { at: at(6), kind: "pick", from: "library", action: "downloaded", typed: true, words: 2, matched: [], item: { ...item, tagged: false, template: 4 } },
      { at: at(7), kind: "problem", where: "sync", what: "bucket gone" },
      { at: at(8), kind: "problem", where: "sync", what: "bucket gone" },
      { at: at(9), kind: "snapshot", items: 5, stills: 5, gifs: 0, videos: 0, tagged: 1, ai: 0, favourites: 0, used: 1, linkOnly: 0, fromComments: 1, sites: { reddit: 5 }, hashed: 5, templateNear: 0, templateClose: 0 },
      { at: at(10), kind: "lifecycle", what: "startup", version: "0.1.0", items: 0 },
    ].map((e) => DiaryEvent.parse(e));
    const r = diaryReport(events);
    expect(r.keeps).toMatchObject({ saved: 1, failed: 1, fromComments: 1, byVia: { button: 1 } });
    expect(r.picker).toMatchObject({ sessions: 3, picked: 2, abandoned: 1, typedPicks: 1, firstScreenPicks: 1, medianMsToPick: 4000, suggestedSessions: 1 });
    expect(r.finding).toMatchObject({ matchedBy: { "user-tag": 1, title: 1 }, unmatched: 1 });
    expect(r.uses).toMatchObject({ total: 2, fromPicker: 1, fromLibrary: 1, template: { near: 1, hashed: 1 } });
    expect(r.problems).toEqual([{ where: "sync", what: "bucket gone", count: 2 }]);
    // Five items in the snapshot, none at the next start: a lost library.
    expect(r.lifecycle.shrinks).toBe(1);
    expect(r.days).toBe(1);
  });
});
