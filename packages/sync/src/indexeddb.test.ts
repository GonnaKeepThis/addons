import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { DeviceStore, libraryIdOf } from "./index";
import { IndexedDbDeviceRows } from "./indexeddb";

describe("DeviceStore in IndexedDB", () => {
  it("keeps one key pair per device, the seen roster only grows, clear makes a new device", async () => {
    const indexedDB = new IDBFactory();
    const a = new DeviceStore(new IndexedDbDeviceRows({ indexedDB, IDBKeyRange }));
    const k1 = await a.keys();
    const b = new DeviceStore(new IndexedDbDeviceRows({ indexedDB, IDBKeyRange }));
    const k2 = await b.keys();
    expect(k2.id).toBe(k1.id);
    // The stored private key still works.
    const sig = await crypto.subtle.sign("Ed25519", k2.sig.privateKey, new TextEncoder().encode("x"));
    expect(await crypto.subtle.verify("Ed25519", k1.sig.publicKey, sig, new TextEncoder().encode("x"))).toBe(true);
    await a.saveSeen("lib", { length: 3, head: "h3" });
    await a.saveSeen("lib", { length: 2, head: "h2" });
    expect(await b.seen("lib")).toEqual({ length: 3, head: "h3" });
    await a.clear();
    expect((await a.keys()).id).not.toBe(k1.id);
    expect(await a.seen("lib")).toBeUndefined();
  });

  it("library ids are stable per key", async () => {
    const k = new Uint8Array(32).fill(7);
    expect(await libraryIdOf(k)).toBe(await libraryIdOf(new Uint8Array(32).fill(7)));
    expect(await libraryIdOf(k)).not.toBe(await libraryIdOf(new Uint8Array(32).fill(8)));
  });
});
