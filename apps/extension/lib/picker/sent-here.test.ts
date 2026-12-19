import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { seedLibrary } from "@gonnakeepthis/library";
import { describe, expect, it, vi } from "vitest";
import { PickerBackend, type PickerImages } from "./backend";
import type { PickerSearchResponse } from "./messages";
import { conversationKey, sentHereStore, stepAside } from "./sent-here";

const NOW = new Date("2026-11-27T10:00:00.000Z");
const render = async (_: unknown, i: number) =>
  new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i, i + 1, i + 2])], { type: "image/png" });

function memoryArea() {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: async (items: Record<string, unknown>) => void Object.assign(data, structuredClone(items)),
    update: async (keys: string | readonly string[], change: (got: Record<string, unknown>) => Record<string, unknown> | undefined) => {
      const got = Object.fromEntries((typeof keys === "string" ? [keys] : [...keys]).filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
      const writes = change(got);
      if (writes) Object.assign(data, structuredClone(writes));
      return { ...got, ...writes };
    },
  };
}

describe("sent here", () => {
  it("names a conversation by page, a Reddit thread by its post", () => {
    expect(conversationKey(new URL("https://www.reddit.com/r/funny/comments/abc123/title/def456/?context=3"))).toBe("reddit.com/r/funny/comments/abc123");
    expect(conversationKey(new URL("https://discord.com/channels/1/2#x"))).toBe("discord.com/channels/1/2");
  });

  it("moves sent ones behind the rest", () => {
    const sent = (x: string) => x.startsWith("s");
    expect(stepAside(["s1", "a", "b", "c", "d"], sent, 2)).toEqual(["a", "b", "s1", "c", "d"]);
    expect(stepAside(["s1", "a", "s2", "b"], sent, Infinity)).toEqual(["a", "b", "s1", "s2"]);
    expect(stepAside(["a", "b"], sent, 1)).toEqual(["a", "b"]);
  });

  it("remembers for a day, per conversation, by hash only", async () => {
    const area = memoryArea();
    const store = sentHereStore(area);
    await store.add("reddit.com/r/x/comments/1", "item-1", NOW);
    expect([...(await store.recent("reddit.com/r/x/comments/1", NOW)).keys()]).toEqual(["item-1"]);
    expect((await store.recent("reddit.com/r/x/comments/2", NOW)).size).toBe(0);
    expect((await store.recent("reddit.com/r/x/comments/1", new Date(NOW.getTime() + 25 * 3600e3))).size).toBe(0);
    expect(JSON.stringify(area.data)).not.toContain("reddit");
  });

  it("orders the picker in sections and steps aside what was sent in this conversation", async () => {
    const storage = new MemoryStorage();
    await seedLibrary(storage, render, undefined, NOW.getTime());
    const images: PickerImages = { thumbnail: vi.fn(async () => "data:image/webp;base64,AA"), toPng: vi.fn() };
    let clock = NOW;
    const backend = new PickerBackend(storage, images, () => clock, undefined, undefined, undefined, undefined, sentHereStore(memoryArea()));
    const search = (session: string, chat?: string) =>
      backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 40, have: [], session, ...(chat ? { chat } : {}) }) as Promise<PickerSearchResponse>;

    const before = await search("a", "t/1");
    if (!before.ok) throw new Error(before.error);
    expect(before.sections?.map((s) => s.id)).toEqual(["recent", "go-to", "new", "rest"]);
    const first = before.items[0]!;

    clock = new Date(NOW.getTime() + 60_000);
    await backend.handle({ type: "gonnakeepthis/picker-used", id: first.id, chat: "t/1" });

    // Same thread: still in Recent, but last in it and marked.
    const here = await search("b", "t/1");
    if (!here.ok) throw new Error(here.error);
    const recent = here.items.slice(0, here.sections![0]!.count);
    expect(recent.at(-1)).toMatchObject({ id: first.id, sentHere: clock.toISOString() });
    expect(recent.slice(0, -1).some((i) => i.sentHere)).toBe(false);
    // Another thread: first, unmarked.
    const elsewhere = await search("c", "t/2");
    expect(elsewhere.ok && elsewhere.items[0]).toMatchObject({ id: first.id });
    expect(elsewhere.ok && elsewhere.items[0]?.sentHere).toBeUndefined();
  });
});
