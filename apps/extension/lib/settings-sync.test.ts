import { MemoryObjectStore, readSettingsDoc } from "@gonnakeepthis/sync";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type Area,
  isLocalAddress,
  loadState,
  noteSettingChanges,
  type Place,
  projectShortcuts,
  runSettingsSync,
  type SettingsEnv,
  setOnlyHere,
  changeQuietly,
  storedSettings,
  suggestedShortcuts,
} from "./settings-sync";

const PREFIX = "gonnakeepthis/";

function memoryArea(): Area & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    data,
    async get(keys) {
      const list = keys === null ? Object.keys(data) : Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, copy(data[k])]));
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data[k] = copy(v);
    },
  };
}

const SUGGESTED = { "open-picker": "Alt+Shift+K", "toggle-keep-buttons": "Alt+Shift+H" };

function fakeShortcuts(canUpdate: boolean) {
  const current: Record<string, string> = { ...SUGGESTED };
  return {
    current,
    api: {
      getAll: async () => Object.entries(current).map(([name, shortcut]) => ({ name, shortcut })),
      ...(canUpdate
        ? {
            update: async ({ name, shortcut }: { name: string; shortcut: string }) => void (current[name] = shortcut),
            reset: async (name: string) => void (current[name] = SUGGESTED[name as keyof typeof SUGGESTED]),
          }
        : {}),
    },
  };
}

let clock = Date.parse("2026-12-03T10:00:00.000Z");
const tick = () => (clock += 1000);

function device(by: string, place: Place) {
  const area = memoryArea();
  const shortcuts = fakeShortcuts(place.family === "firefox");
  const env: SettingsEnv = {
    area,
    settings: storedSettings({ builtinAi: place.family === "chromium" }),
    shortcuts: { api: shortcuts.api, suggested: SUGGESTED, place },
    by,
    now: tick,
  };
  return { area, env, shortcuts, set: (items: Record<string, unknown>) => area.set(items).then(() => noteSettingChanges(env)) };
}

type Device = ReturnType<typeof device>;
const sync = (d: Device, store: MemoryObjectStore, encrypted = true) => runSettingsSync({ ...d.env, store, prefix: PREFIX, encrypted });

describe("settings sync between browsers", () => {
  let store: MemoryObjectStore;
  let a: Device;
  let b: Device;
  beforeEach(async () => {
    store = new MemoryObjectStore();
    a = device("Firefox on Mac", { family: "firefox", computer: "mac" });
    b = device("Firefox on Mac", { family: "firefox", computer: "mac" });
    await noteSettingChanges(a.env);
    await noteSettingChanges(b.env);
  });

  it("keeps the settings of another edition's features it doesn't know, on the far side, through its own changes", async () => {
    // What a build with extras wrote: a choice of its own AI connection, and a value of a newer kind under an id nobody here knows.
    const theirs = {
      "ai.elsewhere.tagging": { v: true, at: "2026-12-07T10:00:00.000Z", by: "Chrome on Mac" },
      "ai.elsewhere.stopped": { at: "2026-12-07T10:00:00.000Z", gone: true },
      "later.kind": { w: 1, at: "2026-12-07T10:00:00.000Z" },
    };
    await store.put(`${PREFIX}settings.json`, JSON.stringify({ format: "gonnakeepthis-settings", version: 1, entries: theirs }));
    await a.set({ "gonnakeepthis:overlay": { enabled: true, hiddenOn: ["bluesky"] } });
    await sync(a, store);
    const after = JSON.parse(await (await store.get(`${PREFIX}settings.json`))!.body.text()) as { entries: Record<string, unknown> };
    for (const [id, entry] of Object.entries(theirs)) expect(after.entries[id], id).toEqual(entry);
    expect(after.entries["overlay.hidden.bluesky"]).toMatchObject({ v: true });
    // Nothing of theirs was written here either.
    expect(Object.keys(a.area.data).some((k) => k.includes("elsewhere"))).toBe(false);
  });

  it("a quick switch (the Keep-buttons shortcut) stays on its device; the same change from Settings travels", async () => {
    await a.set({ "gonnakeepthis:overlay": { enabled: true, hiddenOn: [] } });
    await sync(a, store);
    changeQuietly(["overlay."], clock);
    await a.set({ "gonnakeepthis:overlay": { enabled: false, hiddenOn: [] } });
    await sync(a, store);
    await sync(b, store);
    expect((b.area.data["gonnakeepthis:overlay"] as { enabled?: boolean } | undefined)?.enabled).not.toBe(false);
    await a.set({ "gonnakeepthis:overlay": { enabled: true, hiddenOn: ["bluesky"] } });
    await sync(a, store);
    await sync(b, store);
    expect(b.area.data["gonnakeepthis:overlay"]).toEqual({ enabled: true, hiddenOn: ["bluesky"] });
  });

  it("brings changed settings over, and a fresh browser's defaults overwrite nothing", async () => {
    await a.set({ "gonnakeepthis:saving": { store: "link", keepWhenUsed: true }, "gonnakeepthis:overlay": { enabled: true, hiddenOn: ["bluesky"] } });
    await sync(a, store);
    await sync(b, store);
    expect(b.area.data["gonnakeepthis:saving"]).toEqual({ store: "link" });
    expect(b.area.data["gonnakeepthis:overlay"]).toEqual({ enabled: true, hiddenOn: ["bluesky"] });
    // B applying them is not B changing them: nothing new to send.
    expect((await sync(b, store)).pushed).toBe(false);
    // Turning a switch back to its default travels too.
    await b.set({ "gonnakeepthis:overlay": { enabled: true, hiddenOn: [] } });
    await sync(b, store);
    await sync(a, store);
    expect(a.area.data["gonnakeepthis:overlay"]).toEqual({ enabled: true, hiddenOn: [] });
  });

  const keysOf = (d: { area: { data: Record<string, unknown> } }) => (d.area.data.aiSettings as { keys?: Record<string, string> } | undefined)?.keys;
  const withKeys = (keys: Record<string, string>) => ({ aiSettings: { keys: { anthropic: "", openai: "", gemini: "", fal: "", ...keys } } });

  it("keeps a key on its browser until the user says all browsers; then replacing and removing it reach everywhere", async () => {
    await a.set(withKeys({ gemini: "AQ.one" }));
    await sync(a, store);
    await sync(b, store);
    expect(keysOf(b)?.gemini ?? "").toBe("");
    expect((await readSettingsDoc(store, PREFIX)).doc.entries.has("secret.ai.gemini")).toBe(false);

    await setOnlyHere(a.area, "secret.ai.gemini", false);
    await sync(a, store);
    await sync(b, store);
    expect(keysOf(b)?.gemini).toBe("AQ.one");
    // Written where builds from before one store read it, too.
    expect((b.area.data.aiEditSettings as { gemini: { apiKey: string } }).gemini.apiKey).toBe("AQ.one");

    // Rotated on B, the key B received: the new one reaches A.
    await b.set(withKeys({ gemini: "AQ.two" }));
    await sync(b, store);
    await sync(a, store);
    expect(keysOf(a)?.gemini).toBe("AQ.two");

    // Removed on A: gone everywhere, the old copy too.
    await a.set(withKeys({}));
    await sync(a, store);
    await sync(b, store);
    expect(keysOf(b)?.gemini).toBe("");
    expect((b.area.data.aiEditSettings as { gemini: { apiKey: string } }).gemini.apiKey).toBe("");
  });

  it("a browser with the two old AI records moves to one store, keeps every key, and sends nothing it hadn't", async () => {
    // As an older build left them: tagging keys inside their provider, picture keys in a second record.
    await a.set({
      aiSettings: { provider: "anthropic", autoEnrich: true, anthropic: { apiKey: "sk-ant-1", model: "claude-sonnet-5-5" } },
      aiEditSettings: { gemini: { apiKey: "AQ.one" }, fal: { apiKey: "fal-1" }, prefer: "gemini" },
    });
    await setOnlyHere(a.area, "secret.ai.gemini", false);
    await sync(a, store);
    expect(keysOf(a)).toEqual({ anthropic: "sk-ant-1", openai: "", gemini: "AQ.one", fal: "fal-1" });
    expect((a.area.data.aiSettings as { pictures: unknown }).pictures).toEqual({ prefer: "gemini" });
    // Nothing changed for the person: a second look sends nothing.
    expect((await sync(a, store)).pushed).toBe(false);
    await sync(b, store);
    expect(keysOf(b)?.gemini).toBe("AQ.one");
    // Keys never shared stay where they are.
    expect(keysOf(b)?.anthropic).toBe("");
    expect(keysOf(b)?.fal).toBe("");

    // An older build on A rewrites the record its way (no `keys`): its keys are read from where it wrote them.
    await a.set({ aiSettings: { provider: "anthropic", autoEnrich: true, anthropic: { apiKey: "sk-ant-1", model: "claude-sonnet-5-5" } } });
    expect((await sync(a, store)).pushed).toBe(false);
    expect(keysOf(a)).toEqual({ anthropic: "sk-ant-1", openai: "", gemini: "AQ.one", fal: "fal-1" });
  });

  it("never sends keys to a library that is not end-to-end encrypted", async () => {
    await a.set(withKeys({ gemini: "AQ.one" }));
    await setOnlyHere(a.area, "secret.ai.gemini", false);
    await sync(a, store, false);
    expect((await readSettingsDoc(store, PREFIX)).doc.entries.has("secret.ai.gemini")).toBe(false);
  });

  it("an only-here setting neither leaves nor changes", async () => {
    await setOnlyHere(b.area, "saving.store", true);
    await b.set({ "gonnakeepthis:saving": { store: "link", keepWhenUsed: true } });
    await a.set({ "gonnakeepthis:saving": { store: "file", keepWhenUsed: false } });
    await sync(a, store);
    await sync(b, store);
    await sync(a, store);
    expect(b.area.data["gonnakeepthis:saving"]).toEqual({ store: "link", keepWhenUsed: false });
    expect(a.area.data["gonnakeepthis:saving"]).toEqual({ store: "file", keepWhenUsed: false });
  });

  it("keeps a local AI server's setup on its own computer", async () => {
    await a.set({ aiSettings: { provider: "openai-compatible", openaiCompatible: { preset: "ollama", baseUrl: "http://localhost:11434/v1", apiKey: "", model: "llava", jsonMode: "object" } } });
    await sync(a, store);
    const ids = [...(await readSettingsDoc(store, PREFIX)).doc.entries.keys()];
    expect(ids.filter((id) => id.startsWith("ai."))).toEqual([]);
  });

  it("does not switch Firefox to Chrome's built-in AI, and remembers it was asked", async () => {
    const c = device("Chrome on Linux", { family: "chromium", computer: "other" });
    await noteSettingChanges(c.env);
    await c.set({ aiSettings: { provider: "chrome-builtin" } });
    await sync(c, store);
    const result = await sync(a, store);
    expect(result.notHere).toContain("ai.provider");
    expect(a.area.data.aiSettings).toBeUndefined();
    expect((await sync(a, store)).pushed).toBe(false);
  });

  it("applies shortcuts within the same browser and kind of computer only, and only where the browser allows it", async () => {
    const chrome = device("Chrome on Mac", { family: "chromium", computer: "mac" });
    await noteSettingChanges(chrome.env);
    a.shortcuts.current["open-picker"] = "Ctrl+Shift+Space";
    await sync(a, store);
    await sync(b, store);
    await sync(chrome, store);
    expect(b.shortcuts.current["open-picker"]).toBe("Ctrl+Shift+Space");
    expect(chrome.shortcuts.current["open-picker"]).toBe("Alt+Shift+K");

    // A shortcut set by the user in one Chrome reaches another Chrome only as a suggestion.
    chrome.shortcuts.current["open-picker"] = "Command+Shift+Y";
    await sync(chrome, store);
    const chrome2 = device("Chrome on Mac", { family: "chromium", computer: "mac" });
    await noteSettingChanges(chrome2.env);
    const result = await sync(chrome2, store);
    expect(result.notHere).toEqual(["shortcut.open-picker@chromium/mac"]);
    expect(chrome2.shortcuts.current["open-picker"]).toBe("Alt+Shift+K");
  });

  it("asks once when both browsers were customized before settings sync", async () => {
    const x = device("Firefox on Mac", { family: "firefox", computer: "mac" });
    const y = device("Chrome on Linux", { family: "chromium", computer: "other" });
    await x.area.set({ "gonnakeepthis:overlay": { enabled: false, hiddenOn: [] }, "gonnakeepthis:suggest": { enabled: false } });
    await y.area.set({ "gonnakeepthis:overlay": { enabled: true, hiddenOn: ["bluesky"] } });
    await sync(x, store);
    const result = await sync(y, store);
    // overlay.enabled: x has false, y has the default: no conflict, x's travels.
    expect(result.conflicts).toEqual([]);
    expect(y.area.data["gonnakeepthis:overlay"]).toEqual({ enabled: false, hiddenOn: ["bluesky"] });
    expect(y.area.data["gonnakeepthis:suggest"]).toEqual({ enabled: false });

    const z = device("Firefox on Linux", { family: "firefox", computer: "other" });
    await z.area.set({ "gonnakeepthis:picker-scopes": { "discord.com": "shelf-a" } });
    const w = device("Firefox on Windows", { family: "firefox", computer: "other" });
    await w.area.set({ "gonnakeepthis:picker-scopes": { "discord.com": "shelf-b" } });
    await sync(z, store);
    const asked = await sync(w, store);
    expect(asked.conflicts).toEqual([{ id: "picker.scope.discord.com", here: "shelf-b", there: "shelf-a" }]);
    expect((await loadState(w.area))!.conflicts).toHaveLength(1);
  });
});

describe("pieces", () => {
  it("knows local addresses", () => {
    for (const u of ["http://localhost:11434/v1", "http://127.0.0.1:1234", "http://192.168.1.20:8080", "http://studio.local/v1", "http://[::1]:8080"]) expect(isLocalAddress(u), u).toBe(true);
    for (const u of ["https://openrouter.ai/api/v1", "https://api.openai.com/v1", "not a url"]) expect(isLocalAddress(u), u).toBe(false);
  });

  it("projects only shortcuts the user changed", () => {
    const place: Place = { family: "firefox", computer: "mac" };
    const out = projectShortcuts(
      [
        { name: "open-picker", shortcut: "Alt+Shift+K" },
        { name: "toggle-keep-buttons", shortcut: "" },
        { name: "_execute_action", shortcut: "Ctrl+B" },
      ],
      SUGGESTED,
      place,
    );
    expect(out).toEqual({ "shortcut.toggle-keep-buttons@firefox/mac": "" });
  });

  it("reads the manifest's suggestion for this kind of computer", () => {
    const manifest = { commands: { a: { suggested_key: { default: "Ctrl+Shift+A", mac: "Command+Shift+A" } }, b: { suggested_key: { default: "Alt+B" } } } };
    expect(suggestedShortcuts(manifest, "mac", "mac")).toEqual({ a: "Command+Shift+A", b: "Alt+B" });
    expect(suggestedShortcuts(manifest, "other", "linux")).toEqual({ a: "Ctrl+Shift+A", b: "Alt+B" });
  });
});
