import { type DeviceStore, EncryptedObjectStore, MemoryObjectStore, readDeviceRecords } from "@gonnakeepthis/sync";
import { describe, expect, it } from "vitest";
import { forgetEverything, heldSecrets, REMOVED_KEY, writeOwnRecord } from "./devices";
import { type Area, noteSettingChanges, SETTINGS_SYNC_KEY, setOnlyHere, storedSettings } from "./settings-sync";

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
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
  };
}

const settings = storedSettings({ builtinAi: false });

describe("this device's record", () => {
  it("lists the keys it holds by their last four characters and where they travel", async () => {
    const area = memoryArea();
    await area.set({ aiSettings: { provider: "anthropic", anthropic: { apiKey: "sk-ant-1234WXYZ" } }, aiEditSettings: { gemini: { apiKey: "AQ.abcd9876" } } });
    const env = { area, settings, by: "Firefox on Mac" };
    await noteSettingChanges(env);
    await setOnlyHere(area, "secret.ai.gemini", false);
    expect(await heldSecrets(env)).toEqual([
      { id: "secret.ai.anthropic", last4: "WXYZ", scope: "here" },
      { id: "secret.ai.gemini", last4: "9876", scope: "all" },
    ]);
  });

  it("names itself, keeps its first-seen date, and steps around names other devices took", async () => {
    const store = new EncryptedObjectStore(new MemoryObjectStore(), btoa(String.fromCharCode(...new Uint8Array(32).fill(1))));
    const where = { browser: "firefox", os: "mac", version: "0.2.0" };
    const a = await writeOwnRecord({ store, prefix: "gk/", deviceId: "a", where, holds: [], now: new Date("2026-12-01T00:00:00Z") });
    const b = await writeOwnRecord({ store, prefix: "gk/", deviceId: "b", where, holds: [], now: new Date("2026-12-02T00:00:00Z") });
    expect([a.inferredName, b.inferredName]).toEqual(["Firefox on Mac", "Firefox on Mac 2"]);
    const again = await writeOwnRecord({ store, prefix: "gk/", deviceId: "a", where, holds: [], now: new Date("2026-12-03T00:00:00Z") });
    expect(again.firstSeen).toBe("2026-12-01T00:00:00.000Z");
    expect(again.inferredName).toBe("Firefox on Mac");
    expect((await readDeviceRecords(store, "gk/")).length).toBe(2);
  });
});

describe("removed by another device", () => {
  it("forgets keys, sync settings, the library and its own key pairs", async () => {
    const area = memoryArea();
    await area.set({
      aiSettings: { provider: "anthropic", anthropic: { apiKey: "sk-ant-1234WXYZ", model: "m" } },
      aiEditSettings: { gemini: { apiKey: "AQ.abcd9876" } },
      "gonnakeepthis:remote-storage": { enabled: true, secretAccessKey: "s", masterKey: "k" },
    });
    await noteSettingChanges({ area, settings, by: "x" });
    let cleared = 0;
    const device = { clear: async () => void cleared++ } as unknown as DeviceStore;
    await forgetEverything({ area, settings, remoteKey: "gonnakeepthis:remote-storage", device, clearLibrary: async () => void cleared++, clearOthers: async () => void cleared++ });
    expect(JSON.stringify(area.data)).not.toMatch(/WXYZ|9876|secretAccessKey/);
    expect(area.data["gonnakeepthis:remote-storage"]).toEqual({ enabled: false });
    expect(area.data[SETTINGS_SYNC_KEY]).toBeUndefined();
    expect(area.data[REMOVED_KEY]).toBeTruthy();
    expect(cleared).toBe(3);
  });
  it("an idle sync writes nothing: the record is rewritten only when it changed or went an hour stale", async () => {
    const plain = new MemoryObjectStore();
    const store = new EncryptedObjectStore(plain, btoa(String.fromCharCode(...new Uint8Array(32).fill(1))));
    const where = { browser: "firefox", os: "mac", version: "0.2.0" };
    const puts = () => plain.calls.filter((c) => c.startsWith("PUT")).length;
    const at = (minutes: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + minutes * 60_000);
    await writeOwnRecord({ store, prefix: "gk/", deviceId: "a", where, holds: [], now: at(0) });
    expect(puts()).toBe(1);
    for (const m of [1, 15, 59]) await writeOwnRecord({ store, prefix: "gk/", deviceId: "a", where, holds: [], now: at(m) });
    expect(puts()).toBe(1);
    await writeOwnRecord({ store, prefix: "gk/", deviceId: "a", where, holds: [{ id: "secret.ai.gemini", last4: "9876", scope: "here" }], now: at(59) });
    expect(puts()).toBe(2);
    await writeOwnRecord({ store, prefix: "gk/", deviceId: "a", where, holds: [{ id: "secret.ai.gemini", last4: "9876", scope: "here" }], now: at(121) });
    expect(puts()).toBe(3);
  });
});
