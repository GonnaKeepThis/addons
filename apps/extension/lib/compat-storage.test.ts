/**
 * What earlier versions left in the extension's own storage (sync setup, AI
 * keys, the folder copy) still reads in this build with nothing lost. The
 * snapshots are in packages/compat/fixtures/storage-local, named by the day
 * their shape was current; like every fixture there, they are only added to.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrateAiStore, readAi } from "./ai-settings";
import { parseFolderSettings, parseMirroredFiles } from "./folder-mirror";
import { isKnownPreset, RemoteSettings, SETTINGS_KEY } from "./remote-settings";
import { addProblem, parseProblems, PROBLEM_LOG_KEY } from "./problem-log";
import { setPlatform } from "./platform";
import { memoryPlatform } from "./platform/memory";

const DIR = join(import.meta.dirname, "../../../packages/compat/fixtures/storage-local");
const snapshots = Object.fromEntries(
  readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f.replace(/\.json$/, ""), JSON.parse(readFileSync(join(DIR, f), "utf8")) as Record<string, unknown>]),
);
const remote = (raw: unknown) => {
  const parsed = RemoteSettings.safeParse(raw ?? {});
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data;
};

describe("stored settings from earlier versions", () => {
  it("every snapshot's sync setup reads with its keys and place intact", () => {
    for (const [name, snap] of Object.entries(snapshots)) {
      const stored = snap[SETTINGS_KEY] as Record<string, unknown> | undefined;
      if (!stored) continue;
      const s = remote(stored);
      // A target this build doesn't know (another edition's) reads with sync off, as "custom"; everything else as it was.
      const known = isKnownPreset(stored.preset);
      for (const [k, v] of Object.entries(stored)) {
        if (!known && (k === "enabled" || k === "preset")) continue;
        expect((s as Record<string, unknown>)[k], `${name}: ${k}`).toEqual(v);
      }
    }
  });

  it("a setup for a target this build doesn't know reads as sync off with every other key kept", () => {
    const stored = snapshots["2026-12-03-account"]![SETTINGS_KEY] as Record<string, unknown>;
    // A build whose extras know its target reads it in full; this test is for a build without them.
    if (isKnownPreset(stored.preset)) return;
    const s = remote(stored);
    expect(s).toMatchObject({ enabled: false, preset: "custom" });
    const { enabled: _enabled, preset: _preset, ...rest } = stored;
    expect(s).toMatchObject(rest);
    expect((s as Record<string, unknown>).account).toEqual(stored.account);
  });

  it("the first bucket setup keeps its old prefix", () => {
    expect(remote(snapshots["2026-11-27-bucket"]![SETTINGS_KEY]).prefix).toBe("memes/");
  });

  it("AI keys from every shape they were kept in", () => {
    const first = readAi(snapshots["2026-11-27-bucket"]!);
    expect(first.provider).toBe("off"); // "cloud" was retired
    expect(first.keys).toMatchObject({ anthropic: "sk-ant-fixture", openai: "sk-or-fixture" });

    const twoRecords = readAi(snapshots["2026-12-03-account"]!);
    expect(twoRecords.keys).toEqual({ anthropic: "", openai: "sk-openai-fixture", gemini: "AQ.gemini-fixture", fal: "fal-fixture" });
    expect(twoRecords.provider).toBe("gemini");
    expect(twoRecords.autoEnrich).toBe(true);
    expect(twoRecords.pictures.prefer).toBe("fal");
    expect(twoRecords.openaiCompatible).toMatchObject({ preset: "openai", jsonMode: "object", model: "gpt-4.1-mini" });

    const oneStore = readAi(snapshots["2026-12-07-one-key-store"]!);
    expect(oneStore.keys).toEqual({ anthropic: "sk-ant-fixture", openai: "sk-or-fixture", gemini: "AQ.gemini-fixture", fal: "" });
  });

  it("the folder copy stays on, in its folder, with what it wrote", () => {
    const downloads = parseFolderSettings(snapshots["2026-12-01-folder"]!["gonnakeepthis:folder"]);
    expect(downloads).toMatchObject({ enabled: true, folder: "Memes/kept", deleteOnUnkeep: false, place: "downloads" });
    const files = parseMirroredFiles(snapshots["2026-12-01-folder"]!["gonnakeepthis:folder-files"]);
    expect(Object.keys(files)).toHaveLength(2);
    const picked = parseFolderSettings(snapshots["2026-12-03-account"]!["gonnakeepthis:folder"]);
    expect(picked).toMatchObject({ enabled: true, place: "directory", directoryName: "Reactions" });
  });
});

describe("stored settings a newer version wrote", () => {
  const other = snapshots["2026-12-03-account"]![SETTINGS_KEY] as Record<string, unknown>;
  // The fixture's target keeps fields of its own (the extras that know it read them); read here as the record holds them.
  const tokenOf = (s: RemoteSettings) => ((s as Record<string, unknown>).account as { token?: string } | undefined)?.token;

  it("a sync setup with a field this build does not know keeps it, and keeps everything else", () => {
    const s = remote({ ...other, somethingNew: { a: 1 }, account: { ...(other.account as object), refresh: "r" } });
    expect(tokenOf(s)).toBe("token-fixture");
    expect(s.masterKey).toBe(other.masterKey);
    // Written back as read: the newer version finds its fields again.
    expect(RemoteSettings.parse(s)).toMatchObject({ somethingNew: { a: 1 }, account: { refresh: "r" } });
  });

  it("one value this build cannot read costs only that value, never the keys beside it", () => {
    const s = remote({ ...other, autoSyncMinutes: "hourly", pathStyle: "yes" });
    expect(s.autoSyncMinutes).toBe(15);
    expect(tokenOf(s)).toBe("token-fixture");
    expect(s.masterKey).toBe(other.masterKey);
  });

  it("a kind of storage this build does not know turns sync off here, and keeps the keys", () => {
    const s = remote({ ...other, preset: "icloud" });
    expect(s.enabled).toBe(false);
    expect(tokenOf(s)).toBe("token-fixture");
    expect(s.masterKey).toBe(other.masterKey);
  });

  it("a folder copy with a place this build does not know stays on", () => {
    const f = parseFolderSettings({ enabled: true, folder: "Memes", place: "somewhere-new" });
    expect(f.enabled).toBe(true);
    expect(f.folder).toBe("Memes");
  });

  it("the problem list (Help) reads back whole, and new lines still fold into it", () => {
    const at = Date.parse("2026-12-08T00:00:00Z");
    const list = parseProblems(snapshots["2026-12-08-problem-log"]![PROBLEM_LOG_KEY], at);
    expect(list.map((p) => [p.where, p.site, p.n])).toEqual([
      ["picker", "WhatsApp", 1],
      ["folder", undefined, 3],
      ["background", undefined, 1],
    ]);
    expect(addProblem(list, { where: "folder", text: "write failed: NotAllowedError" }, new Date(at))[0]).toMatchObject({ where: "folder", n: 4 });
  });

  it("an AI record from the 7 Dec builds that names another connection reads as off, every key kept, and nothing stored changes", async () => {
    const snap = snapshots["2026-12-07-hosted-choice"]!;
    const s = readAi(snap);
    expect(s.provider).toBe("off");
    expect(s.pictures.prefer).toBeUndefined();
    expect(s.keys.gemini).toBe("AQ.gemini-fixture");
    expect(s.autoEnrich).toBe(true);
    const p = memoryPlatform();
    await p.storage.set(structuredClone(snap));
    setPlatform(p);
    try {
      // The record already has its keys: nothing to move, nothing written, every key (another edition's too) left as it was.
      expect(await migrateAiStore(p.storage)).toBe(false);
      expect(await p.storage.get(null)).toEqual(snap);
    } finally {
      setPlatform(undefined);
    }
  });
});
