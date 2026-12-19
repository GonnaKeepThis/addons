import { describe, expect, it } from "vitest";
import { DeviceStore, MemoryDeviceRows } from "./index";

describe("DeviceStore", () => {
  it("makes the keys once, non-extractable, and two first loads at once keep one device", async () => {
    const rows = new MemoryDeviceRows();
    const [a, b] = await Promise.all([new DeviceStore(rows).keys(), new DeviceStore(rows).keys()]);
    expect(a.id).toBe(b.id);
    expect(a.sig.privateKey.extractable).toBe(false);
    expect(a.dh.privateKey.extractable).toBe(false);
    expect((await new DeviceStore(rows).keys()).id).toBe(a.id);
  });

  it("the seen roster only grows, and clear makes a new device", async () => {
    const store = new DeviceStore(new MemoryDeviceRows());
    const first = (await store.keys()).id;
    await store.saveSeen("lib", { length: 3, head: "h3" });
    await store.saveSeen("lib", { length: 2, head: "h2" });
    expect(await store.seen("lib")).toEqual({ length: 3, head: "h3" });
    await store.clear();
    expect((await store.keys()).id).not.toBe(first);
    expect(await store.seen("lib")).toBeUndefined();
  });
});
