import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FOLDER_KEY } from "../folder-mirror";
import { OVERLAY_KEY } from "../overlay-settings";
import { memoryPlatform } from "../platform/memory";
import { setPlatform } from "../platform";
import { storedSettings } from "../settings-sync";
import { SETTINGS_KEY, STATUS_KEY } from "../remote-settings";
import { type Feature, aiFeature, diaryFeature, buttonsFeature, defineFeature, featureCommands, allFeatures, folderFeature, isGlossaryTitle, pickerFeature, savingFeature, setSite, settingDecl, sitesFeature, syncFeature } from ".";

afterEach(() => setPlatform(undefined));

/** Every setting customized, so every id that can travel shows up. */
const CUSTOM: Record<string, unknown> = {
  "gonnakeepthis:saving": { store: "link", keepWhenUsed: false },
  "gonnakeepthis:suggest": { enabled: false },
  "gonnakeepthis:picker-scopes": { "discord.com": "shelf-a" },
  "gonnakeepthis:sites": ["bluesky", "discord"],
  [OVERLAY_KEY]: { enabled: false, hiddenOn: ["bluesky", "reddit"] },
  aiSettings: {
    provider: "anthropic",
    autoEnrich: true,
    anthropic: { model: "claude-x" },
    openaiCompatible: { preset: "openai", baseUrl: "https://example.com/v1", model: "m", jsonMode: false },
    gemini: { model: "g" },
    keys: { anthropic: "sk-ant", openai: "k", gemini: "AQ.x", fal: "fal" },
    pictures: { prefer: "fal" },
  },
};

describe("the registry", () => {
  it("names features with glossary words", () => {
    for (const f of allFeatures()) expect(isGlossaryTitle(f.title), f.id).toBe(true);
    expect(isGlossaryTitle("Keep buttons")).toBe(false);
    expect(savingFeature.title).toBe("Keeping");
  });

  it("refuses invented ids for a store where nothing travels", () => {
    const base: Omit<Feature<object>, "stores"> = { id: "x", title: "Folder", icon: "folder", section: "x", here: async () => ({}), requires: () => [], readiness: () => ({ state: "off", line: "" }), leaves: () => ({ text: "" }), syncRows: () => [], commands: [], e2e: [] };
    expect(() => defineFeature({ ...base, stores: [{ key: "k", settings: [], stored: () => ({}) as never }] })).toThrow(/this-device/);
    expect(() => defineFeature({ ...base, stores: [{ key: "k", sync: "this-device" }] })).not.toThrow();
    expect(() => defineFeature({ ...base, title: "Folder copy", stores: [] })).toThrow(/glossary/);
  });

  it("declares every setting id its stores send, with the right rule", () => {
    for (const f of allFeatures())
      for (const s of f.stores) {
        if (!("stored" in s)) continue;
        const ids = Object.keys(s.stored({ builtinAi: true }).project(CUSTOM[s.key]).values);
        expect(ids.length, s.key).toBeGreaterThan(0);
        for (const id of ids) {
          const d = settingDecl(f, id);
          expect(d, id).toBeDefined();
          expect(d!.sync, id).toBe(id.startsWith("secret.") ? "secret" : "all-devices");
        }
      }
  });

  it("keeps settings sync's keys, order and ids as before the registry (the AI keys now in one store, under the same ids)", () => {
    const all = storedSettings({ builtinAi: true });
    expect(all.map((s) => s.key)).toEqual([
      "gonnakeepthis:saving",
      "gonnakeepthis:overlay",
      "gonnakeepthis:sites",
      "gonnakeepthis:suggest",
      "aiSettings",
      "gonnakeepthis:picker-scopes",
      "gonnakeepthis:hints-seen",
      "gonnakeepthis:first-steps-hidden",
    ]);
    const ids = all.flatMap((s) => Object.keys(s.project(CUSTOM[s.key]).values)).sort();
    expect(ids).toEqual(
      [
        "overlay.enabled",
        "overlay.hidden.bluesky",
        "overlay.hidden.reddit",
        "ai.provider",
        "ai.autoEnrich",
        "ai.anthropic.model",
        "ai.openai.preset",
        "ai.openai.baseUrl",
        "ai.openai.model",
        "ai.openai.jsonMode",
        "ai.gemini.model",
        "secret.ai.anthropic",
        "secret.ai.openai",
        "ai.edit.prefer",
        "secret.ai.gemini",
        "secret.ai.fal",
        "saving.store",
        "saving.keepWhenUsed",
        "suggest.enabled",
        "picker.scope.discord.com",
        "sites.bluesky",
        "sites.discord",
      ].sort(),
    );
    // The folder is this device's: nothing of it travels.
    expect(all.some((s) => s.key === FOLDER_KEY)).toBe(false);
  });

  it("gives the command bar's entries in their old order", () => {
    expect(featureCommands("Settings").map((c) => c.id)).toEqual(["sync", "link", "ai", "connect-ai", "folder", "buttons", "sites", "picker", "saving", "look", "diary"]);
  });

  it("this-device stores declare no setting ids", () => {
    for (const f of allFeatures()) for (const s of f.stores) if ("sync" in s) expect(settingDecl(f, `${f.id}.anything`)).toBeUndefined();
  });
});

describe("readiness from what this device has", () => {
  it("Folder: off, then waiting for the downloads permission, then ready", async () => {
    const p = memoryPlatform();
    expect(folderFeature.readiness(await folderFeature.here(p))).toMatchObject({ state: "off", line: "Off" });
    await p.storage.set({ [FOLDER_KEY]: { enabled: true } });
    const waiting = folderFeature.readiness(await folderFeature.here(p));
    expect(waiting).toMatchObject({ state: "needs-you", line: "Downloads/GonnaKeepThis · 0 files", missing: [{ kind: "permission" }] });
    p.granted.add("downloads");
    expect(folderFeature.readiness(await folderFeature.here(p))).toMatchObject({ state: "ready", line: "Downloads/GonnaKeepThis · 0 files" });
  });

  it("Keep buttons: on by default, hidden per site, and their sync rows", async () => {
    const p = memoryPlatform();
    expect(buttonsFeature.readiness(await buttonsFeature.here(p))).toEqual({ state: "ready", line: "On" });
    await p.storage.set({ [OVERLAY_KEY]: { enabled: true, hiddenOn: ["reddit"] } });
    const h = await buttonsFeature.here(p);
    expect(buttonsFeature.readiness(h)).toMatchObject({ state: "off", line: "Off on every site" });
    expect(buttonsFeature.syncRows(h).map((r) => r.ids)).toEqual([["overlay.enabled"], ["overlay.hidden.reddit"]]);
  });

  it("AI: a provider chosen elsewhere is not ready until this device allows reaching it", async () => {
    const p = memoryPlatform({ data: { aiSettings: { provider: "anthropic", anthropic: { apiKey: "sk-ant-x" } } } });
    const stuck = aiFeature.readiness(await aiFeature.here(p));
    expect(stuck.state).toBe("needs-you");
    expect(stuck.missing?.[0]?.kind).toBe("origins");
    const first = stuck.missing![0]!;
    const origins = first.kind === "origins" ? first.origins : [];
    for (const o of origins) p.granted.add(o);
    const h = await aiFeature.here(p);
    expect(aiFeature.readiness(h).state).toBe("ready");
    expect(aiFeature.leaves(h).to).toBe(h.tagging.state === "ready" ? h.tagging.label : undefined);
  });

  it("AI: one tile over its capabilities, worst first", async () => {
    // Picture tools ready, tagging chosen elsewhere without its key here: the tile needs you, and names tagging's problem.
    const p = memoryPlatform({ data: { aiSettings: { provider: "anthropic" }, aiEditSettings: { fal: { apiKey: "fal-key" } } } });
    const h = await aiFeature.here(p);
    expect(aiFeature.capabilities!.map((c) => [c.id, c.readiness(h).state])).toEqual([
      ["tagging", "needs-you"],
      ["picture-tools", "ready"],
    ]);
    const tile = aiFeature.readiness(h);
    expect(tile.state).toBe("needs-you");
    expect(tile.line).toMatch(/its key isn't here$/);
    expect(aiFeature.capabilities![1]!.leaves(h).to).toBe("fal");
    // Only picture tools: ready, named by their provider.
    const only = await aiFeature.here(memoryPlatform({ data: { aiEditSettings: { fal: { apiKey: "fal-key" } } } }));
    expect(aiFeature.readiness(only)).toEqual({ state: "ready", line: "fal" });
  });

  it("AI: the queue is a detail, never readiness", async () => {
    const p = memoryPlatform({ data: { aiSettings: { provider: "anthropic", anthropic: { apiKey: "k" } } }, granted: ["https://api.anthropic.com/*"] });
    p.reply = () => ({ jobs: [{ id: "a", status: "queued" }, { id: "b", status: "failed" }] });
    const h = await aiFeature.here(p);
    expect(aiFeature.readiness(h).state).toBe("ready");
    expect(await aiFeature.detail!(h, p)).toBe("1 waiting");
  });

  it("Picker: no shortcut needs you; suggestions do not change the tile line", async () => {
    const p = memoryPlatform();
    expect(pickerFeature.readiness(await pickerFeature.here(p))).toMatchObject({ state: "needs-you", line: "No shortcut", missing: [{ kind: "shortcut" }], why: expect.stringContaining("right-click a text box") });
    p.bindings = [{ name: "open-picker", shortcut: "Alt+Shift+K" }];
    expect(pickerFeature.readiness(await pickerFeature.here(p))).toEqual({ state: "ready", line: "Alt+Shift+K" });
  });

  it("Sync: the tile says what the sync line says; a passphrase or sign-in missing here needs you", async () => {
    const p = memoryPlatform();
    expect(syncFeature.readiness(await syncFeature.here(p))).toEqual({ state: "off", line: "Only on this device · sync" });
    const bucket = { enabled: true, preset: "r2", endpoint: "https://acc.r2.cloudflarestorage.com", bucket: "b", accessKeyId: "a", secretAccessKey: "s", encrypt: true, settingsSync: true };
    await p.storage.set({ [SETTINGS_KEY]: bucket, [STATUS_KEY]: { state: "ok", at: new Date().toISOString(), message: "" } });
    const locked = syncFeature.readiness(await syncFeature.here(p));
    expect(locked).toMatchObject({ state: "needs-you", line: "R2 · synced just now", missing: [{ kind: "passphrase" }] });
    await p.storage.set({ [SETTINGS_KEY]: { ...bucket, masterKey: "k".repeat(44) } });
    const h = await syncFeature.here(p);
    expect(h.access).toBe(false);
    expect(syncFeature.readiness(h)).toMatchObject({ state: "needs-you", missing: [{ kind: "origins" }] });
    const need = syncFeature.readiness(h).missing![0]!;
    for (const o of need.kind === "origins" ? need.origins : []) p.granted.add(o);
    const ok = await syncFeature.here(p);
    expect(syncFeature.readiness(ok)).toEqual({ state: "ready", line: "R2 · synced just now" });
    expect(syncFeature.capabilities!.map((c) => c.readiness(ok).state)).toEqual(["ready", "ready"]);
    expect(syncFeature.leaves(ok)).toMatchObject({ to: "your own storage" });
  });

  it("Sites: Reddit always; a site on elsewhere but not allowed here needs you; turning on asks first", async () => {
    const p = memoryPlatform();
    expect(sitesFeature.readiness(await sitesFeature.here(p))).toEqual({ state: "ready", line: "Reddit" });
    await p.storage.set({ "gonnakeepthis:sites": ["bluesky"] });
    expect(sitesFeature.readiness(await sitesFeature.here(p))).toMatchObject({ state: "needs-you", line: "Bluesky · not allowed here", missing: [{ kind: "origins" }] });
    expect(await setSite(p, "bluesky", true)).toBe("on");
    expect(sitesFeature.readiness(await sitesFeature.here(p))).toEqual({ state: "ready", line: "Reddit, Bluesky" });
    expect(await setSite(p, "bluesky", false)).toBe("off");
    expect(p.granted.has("https://bsky.app/*")).toBe(false);
    expect(sitesFeature.readiness(await sitesFeature.here(p))).toEqual({ state: "ready", line: "Reddit" });
  });

  it("Usage diary: off for a store install, on for a developer one until switched", async () => {
    const p = memoryPlatform();
    expect(diaryFeature.readiness(await diaryFeature.here(p))).toEqual({ state: "off", line: "Off" });
    p.install = "development";
    expect(diaryFeature.readiness(await diaryFeature.here(p))).toEqual({ state: "ready", line: "On" });
    await p.storage.set({ "gonnakeepthis:diary": { enabled: false } });
    expect(diaryFeature.readiness(await diaryFeature.here(p))).toEqual({ state: "off", line: "Off" });
  });

  it("AI: off with no key anywhere", async () => {
    expect(aiFeature.readiness(await aiFeature.here(memoryPlatform()))).toEqual({ state: "off", line: "Not connected" });
  });
});

describe("the platform floor", () => {
  it("watches only the keys asked for", async () => {
    const p = memoryPlatform();
    const seen: string[] = [];
    const stop = p.storage.watch(["a"], (c) => seen.push(...Object.keys(c)));
    await p.storage.set({ a: 1, b: 2 });
    await p.storage.set({ b: 3 });
    stop();
    await p.storage.set({ a: 4 });
    expect(seen).toEqual(["a", "b"]);
  });

  // The ported features and shared screens reach the browser only through lib/platform.
  const PORTED = [
    "lib/features/ai.ts",
    "lib/features/buttons.ts",
    "lib/features/folder.ts",
    "lib/features/define.ts",
    "lib/ai-settings.ts",
    "lib/saving-settings.ts",
    "lib/suggest-settings.ts",
    "lib/picker/scopes.ts",
    "lib/features/picker.ts",
    "lib/features/saving.ts",
    "lib/features/sync.ts",
    "lib/features/sites.ts",
    "lib/features/diary.ts",
    "lib/diary.ts",
    "entrypoints/options/DiarySection.tsx",
    "entrypoints/options/SitesSection.tsx",
    "lib/sync-line.ts",
    "lib/remote-settings.ts",
    "entrypoints/options/SavingSection.tsx",
    "entrypoints/options/PickerSection.tsx",
    "entrypoints/options/useFollow.ts",
    "lib/ai-features.ts",
    "lib/permissions.ts",
    "lib/key-scope.ts",
    "lib/overlay-settings.ts",
    "lib/settings-sync.ts",
    "lib/settings-sync-env.ts",
    "entrypoints/options/AiSection.tsx",
    "entrypoints/options/ButtonsSection.tsx",
    "entrypoints/options/FolderSection.tsx",
    "entrypoints/options/KeyScope.tsx",
    "entrypoints/options/CheckEverything.tsx",
    "ui/SyncLine.tsx",
    "ui/FirstSteps.tsx",
    "ui/PickerShortcut.tsx",
    "ui/first-steps.ts",
    "ui/folder-files.ts",
  ];
  it.each(PORTED)("%s has no direct browser.* call", (file) => {
    const code = readFileSync(join(__dirname, "../..", file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .replace(/"[^"\n]*"|`[^`]*`/g, '""');
    expect(code).not.toMatch(/\bbrowser(\.[a-zA-Z]|\s+as\b)/);
  });
});
