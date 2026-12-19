import { describe, expect, it } from "vitest";
import { migrateAiStore, readAi } from "./ai-settings";

function area(data: Record<string, unknown>) {
  return {
    data,
    async get(keys: string | string[]) {
      return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, structuredClone(items));
    },
  };
}

describe("moving to one AI store", () => {
  it("moves both old records into one, keeps the copy older builds read, and does it once", async () => {
    const a = area({
      aiSettings: { provider: "anthropic", anthropic: { apiKey: "sk-ant-1", model: "claude-sonnet-5-5" } },
      aiEditSettings: { gemini: { apiKey: "AQ.1" }, fal: { apiKey: "" } },
    });
    expect(await migrateAiStore(a)).toBe(true);
    expect((a.data.aiSettings as { keys: unknown }).keys).toEqual({ anthropic: "sk-ant-1", openai: "", gemini: "AQ.1", fal: "" });
    expect(a.data.aiSettings).toMatchObject({ provider: "anthropic", anthropic: { apiKey: "sk-ant-1" } });
    expect(a.data.aiEditSettings).toEqual({ gemini: { apiKey: "AQ.1" }, fal: { apiKey: "" } });
    expect(await migrateAiStore(a)).toBe(false);
    expect(readAi(a.data).keys.gemini).toBe("AQ.1");
  });

  it("a browser with no AI settings gets none", async () => {
    const a = area({});
    expect(await migrateAiStore(a)).toBe(false);
    expect(a.data).toEqual({});
  });

  it("only picture keys, no tagging record: still moved", async () => {
    const a = area({ aiEditSettings: { fal: { apiKey: "fal-1" } } });
    expect(await migrateAiStore(a)).toBe(true);
    expect(readAi(a.data).keys.fal).toBe("fal-1");
  });
});
