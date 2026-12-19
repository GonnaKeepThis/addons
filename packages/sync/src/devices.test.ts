import { type ObjectStore, PreconditionFailedError } from "@gonnakeepthis/core";
import { S3ObjectStore } from "@gonnakeepthis/storage-s3";
import { fakeS3 } from "@gonnakeepthis/storage-s3/testing";
import { describe, expect, it } from "vitest";
import {
  deviceInfo,
  DeviceRemovedError,
  deviceName,
  EncryptedObjectStore,
  inferDeviceName,
  libraryNoteKey,
  MemoryObjectStore,
  NeedsPassphraseError,
  newDeviceKeys,
  openLibrary,
  readDeviceNames,
  readDeviceRecords,
  readRoster,
  removeDevices,
  renameDevice,
  RosterError,
  RosterRollbackError,
  StaleEpochError,
  writeDeviceRecord,
  writeRoster,
} from "./index";

const PREFIX = "gk/";
const LIB = "lib";
const FAST = { iterations: 1000 };
const master = () => crypto.getRandomValues(new Uint8Array(32));
const eq = (a?: Uint8Array, b?: Uint8Array) => !!a && !!b && Buffer.from(a).equals(Buffer.from(b));

async function setup() {
  const plain = new MemoryObjectStore();
  const key = master();
  const a = await newDeviceKeys();
  const opened = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key, passphrase: "a long passphrase", ...FAST });
  return { plain, key, a, opened };
}

describe("openLibrary", () => {
  it("starts the roster on the first device, with epoch 0 = the master key", async () => {
    const { key, opened, a } = await setup();
    expect(opened.wrote).toBe("genesis");
    expect(opened.state!.devices.has(a.id)).toBe(true);
    expect(opened.state!.anchors.has("pass")).toBe(true);
    expect(opened.keys.current).toBe(0);
    expect(eq(opened.keys.keys.get(0), key)).toBe(true);
  });

  it("a device without the passphrase or key cannot join; with the passphrase it joins", async () => {
    const { plain, key } = await setup();
    const b = await newDeviceKeys();
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b })).rejects.toThrow(NeedsPassphraseError);
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, passphrase: "wrong passphrase!!" })).rejects.toThrow(RosterError);
    const joined = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, passphrase: "a long passphrase" });
    expect(joined.wrote).toBe("joined");
    expect(eq(joined.keys.keys.get(0), key)).toBe(true);
    // Next time it opens its own slot.
    const again = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, seen: joined.seen });
    expect(again.wrote).toBe("");
  });

  it("a device set up before rosters joins at epoch 0 with the master key alone", async () => {
    const { plain, key } = await setup();
    const old = await newDeviceKeys();
    const joined = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: old, masterKey: key });
    expect(joined.wrote).toBe("joined");
    // A wrong key fails the genesis proof: it joins nothing and gets only the key it brought (which opens nothing here).
    const wrong = master();
    const stranger = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), masterKey: wrong });
    expect(String(stranger.problem)).toMatch(/not started by a holder/);
    expect(stranger.state).toBeUndefined();
    expect([...stranger.keys.keys.values()].every((k) => eq(k, wrong))).toBe(true);
  });

  it("a passphrase typed later anchors a roster started without one", async () => {
    const plain = new MemoryObjectStore();
    const key = master();
    const a = await newDeviceKeys();
    const first = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key, ...FAST });
    expect(first.state!.anchors.has("pass")).toBe(false);
    const later = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key, passphrase: "a long passphrase", seen: first.seen, ...FAST });
    expect(later.wrote).toBe("anchored");
    expect(later.state!.anchors.has("pass")).toBe(true);
  });

  it("a note left for the other browsers reads back encrypted and survives a key rotation", async () => {
    const { plain, key, a, opened } = await setup();
    const b = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, passphrase: "a long passphrase" });
    const s0 = new EncryptedObjectStore(plain, { current: 0, keys: new Map([[0, key]]) });
    await s0.put(libraryNoteKey(PREFIX), JSON.stringify({ say: "a secret note" }), { contentType: "application/json" });
    for (const [k, v] of plain.objects) expect(`${k} ${await v.body.text()}`).not.toContain("a secret note");
    const fresh = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: opened.seen });
    const after = await removeDevices({ plain, prefix: PREFIX, device: a, opened: fresh, remove: [b.id] });
    const note = await new EncryptedObjectStore(plain, after.keys).get(libraryNoteKey(PREFIX));
    expect(JSON.parse(await note!.body.text())).toEqual({ say: "a secret note" });
  });

  it("removing a device: it learns it was removed, the rest move to a new key, old objects stay readable", async () => {
    const { plain, key, a, opened } = await setup();
    const b = await newDeviceKeys();
    const c = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, passphrase: "a long passphrase" });
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: c, passphrase: "a long passphrase" });
    const s0 = new EncryptedObjectStore(plain, { current: 0, keys: new Map([[0, key]]) });
    await s0.put(`${PREFIX}files/${"ab".repeat(32)}`, "picture");
    await s0.put(`${PREFIX}manifest.json`, "before");

    const fresh = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: opened.seen });
    const after = await removeDevices({ plain, prefix: PREFIX, device: a, opened: fresh, remove: [b.id] });
    expect(after.keys.current).toBe(1);
    const s1 = new EncryptedObjectStore(plain, after.keys);
    // The manifest written before was sealed again under the new key.
    expect(await (await s1.get(`${PREFIX}manifest.json`))!.body.text()).toBe("before");
    await s1.put(`${PREFIX}manifest.json`, "{}");
    expect(await (await s1.get(`${PREFIX}files/${"ab".repeat(32)}`))!.body.text()).toBe("picture");

    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b })).rejects.toThrow(DeviceRemovedError);
    const cOpen = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: c });
    expect(cOpen.keys.current).toBe(1);
    expect(await (await new EncryptedObjectStore(plain, cOpen.keys).get(`${PREFIX}manifest.json`))!.body.text()).toBe("{}");
    // A manifest b writes with the old key is refused by everyone left.
    await new EncryptedObjectStore(plain, { current: 0, keys: new Map([[0, key]]) }).put(`${PREFIX}manifest.json`, "evil");
    await expect(new EncryptedObjectStore(plain, cOpen.keys).get(`${PREFIX}manifest.json`)).rejects.toThrow(StaleEpochError);
    // A new device joining with the passphrase gets the new key.
    const d = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), passphrase: "a long passphrase" });
    expect(d.keys.current).toBe(1);
  });

  it("an older roster served again is refused by devices that saw the newer one", async () => {
    const { plain, a, opened } = await setup();
    const old = await readRoster(plain, PREFIX);
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), passphrase: "a long passphrase" });
    const seen = (await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: opened.seen })).seen;
    await writeRoster(plain, PREFIX, old.roster!, { roster: undefined, etag: undefined }).catch(async () => {
      await plain.put(`${PREFIX}roster.json`, JSON.stringify(old.roster));
    });
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen })).rejects.toThrow(RosterRollbackError);
  });
});

describe("a device-list problem never blocks the library", () => {
  /** A bucket that refuses every write to roster.json as "changed since read", like R2 behind a compressing CDN did. */
  const refusingRoster = (inner: ObjectStore): ObjectStore => ({
    id: inner.id,
    get: (k) => inner.get(k),
    head: (k) => inner.head(k),
    list: (p) => inner.list(p),
    delete: (k) => inner.delete(k),
    put: (k, body, o) => (k.endsWith("roster.json") ? Promise.reject(new PreconditionFailedError(k)) : inner.put(k, body, o)),
  });

  it("no roster yet, writes refused: opens with the master key, writes nothing, says why", async () => {
    const plain = new MemoryObjectStore();
    const key = master();
    const opened = await openLibrary({ plain: refusingRoster(plain), prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), masterKey: key, ...FAST });
    expect(opened.problem).toBeInstanceOf(PreconditionFailedError);
    expect(opened.keys.current).toBe(0);
    expect(eq(opened.keys.keys.get(0), key)).toBe(true);
    expect(opened.state).toBeUndefined();
    expect(await plain.list(PREFIX)).toEqual([]);
  });

  it("joining, writes refused: gets the keys it can open, the roster stays as it was", async () => {
    const { plain, key } = await setup();
    const before = (await readRoster(plain, PREFIX)).roster!.links.length;
    const opened = await openLibrary({ plain: refusingRoster(plain), prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), masterKey: key, passphrase: "a long passphrase" });
    expect(opened.problem).toBeInstanceOf(PreconditionFailedError);
    expect(eq(opened.keys.keys.get(0), key)).toBe(true);
    expect(opened.state?.epoch).toBe(0);
    expect((await readRoster(plain, PREFIX)).roster!.links.length).toBe(before);
  });

  it("a roster that doesn't check out still lets a key holder sync at epoch 0", async () => {
    const { plain, key } = await setup();
    await plain.put(`${PREFIX}roster.json`, JSON.stringify({ format: "nope" }));
    const opened = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), masterKey: key });
    expect(opened.problem).toBeInstanceOf(RosterError);
    expect(eq(opened.keys.keys.get(0), key)).toBe(true);
    // Without the key there is nothing to fall back on.
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), passphrase: "a long passphrase" })).rejects.toThrow(RosterError);
  });

  it("removal and a rolled-back list still stop sync", async () => {
    const { plain, a, key } = await setup();
    const b = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, masterKey: key });
    const fresh = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key });
    await removeDevices({ plain, prefix: PREFIX, device: a, opened: fresh, remove: [b.id] });
    await expect(openLibrary({ plain: refusingRoster(plain), prefix: PREFIX, libraryId: LIB, device: b, masterKey: key })).rejects.toThrow(DeviceRemovedError);
  });

  it("a removal started on an older list redoes itself on the newest one", async () => {
    const { plain, a, key } = await setup();
    const stale = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key });
    const b = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, masterKey: key });
    const c = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: c, masterKey: key });
    const after = await removeDevices({ plain, prefix: PREFIX, device: a, opened: stale, remove: [b.id] });
    expect(after.state?.removed.has(b.id)).toBe(true);
    expect(after.state?.devices.has(c.id)).toBe(true);
    const cOpen = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: c });
    expect(eq(cOpen.keys.keys.get(1), after.keys.keys.get(1))).toBe(true);
  });

  it("on an S3 service that turns JSON ETags weak, joining and removing still write", async () => {
    const s3 = fakeS3({ compressText: true });
    const plain = new S3ObjectStore({ endpoint: "http://127.0.0.1:9000/", region: "auto", bucket: "bkt", pathStyle: true, credentials: { accessKeyId: "k", secretAccessKey: "s" } }, { fetch: s3.fetchFn });
    // A roster written by an older build, as application/json.
    const key = master();
    const a = await newDeviceKeys();
    const first = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key, ...FAST });
    const raw = s3.objects.get(`${PREFIX}roster.json`)!;
    raw.type = "application/json";
    const b = await newDeviceKeys();
    const joined = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, masterKey: key });
    expect(joined.problem).toBeUndefined();
    expect(joined.wrote).toBe("joined");
    const fresh = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: first.seen! });
    const after = await removeDevices({ plain, prefix: PREFIX, device: a, opened: fresh, remove: [b.id] });
    expect(after.keys.current).toBe(1);
  });
});

describe("device records and names", () => {
  it("records round-trip; names are inferred, renamed anywhere, reset", async () => {
    const { plain, opened, a } = await setup();
    const store = new EncryptedObjectStore(plain, opened.keys);
    const name = inferDeviceName("firefox", "mac");
    expect(name).toBe("Firefox on Mac");
    expect(inferDeviceName("firefox", "mac", [name])).toBe("Firefox on Mac 2");
    const record = { format: "gonnakeepthis-device" as const, id: a.id, kind: "browser", browser: "firefox", os: "mac", inferredName: name, firstSeen: "2026-12-03T00:00:00Z", lastSync: "2026-12-03T00:00:00Z", holds: [{ id: "secret.ai.gemini", last4: "x9Q2", scope: "all" as const }], packs: [] };
    await writeDeviceRecord(store, PREFIX, record);
    const [read] = await readDeviceRecords(store, PREFIX);
    expect(read?.holds[0]?.last4).toBe("x9Q2");
    let names = await renameDevice(store, PREFIX, a.id, "Work laptop", "2026-12-03T10:00:00Z");
    expect(deviceName(read!, names)).toBe("Work laptop");
    // An older rename arriving late does not win.
    names = await renameDevice(store, PREFIX, a.id, "Old name", "2026-12-03T09:00:00Z");
    expect(deviceName(read!, names)).toBe("Work laptop");
    names = await renameDevice(store, PREFIX, a.id, null, "2026-12-03T11:00:00Z");
    expect(deviceName(read!, (await readDeviceNames(store, PREFIX)).names)).toBe("Firefox on Mac");
  });
});

describe("passphrase and recovery code changes", () => {
  it("a new passphrase and a recovery code let new devices join after a rotation", async () => {
    const { plain, a, opened } = await setup();
    const b = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, passphrase: "a long passphrase" });
    const fresh = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: opened.seen });
    const rotated = await removeDevices({ plain, prefix: PREFIX, device: a, opened: fresh, remove: [b.id] });
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, newPassphrase: "the second passphrase", newRecoveryCode: "AAAA-BBBB-CCCC", seen: rotated.seen, ...FAST });
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), passphrase: "a long passphrase" })).rejects.toThrow(RosterError);
    const c = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), passphrase: "the second passphrase" });
    expect(c.keys.current).toBe(1);
    const d = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), recoveryCode: "aaaabbbbcccc" });
    expect(eq(d.keys.keys.get(1), rotated.keys.keys.get(1))).toBe(true);
  });
});
