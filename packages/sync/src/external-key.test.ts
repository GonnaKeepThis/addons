import { describe, expect, it } from "vitest";
import { ExternalKeyRefusedError, MemoryObjectStore, newDeviceKeys, openLibrary, externalKeyKind, readRoster, removeDevices, RosterError, secretKeys, newPrfKdf, verifyRoster } from "./index";

const PREFIX = "gk/";
const LIB = "lib";
const FAST = { iterations: 1000 };
const eq = (a?: Uint8Array, b?: Uint8Array) => !!a && !!b && Buffer.from(a).equals(Buffer.from(b));
const prfOf = () => crypto.getRandomValues(new Uint8Array(32));

async function setup() {
  const plain = new MemoryObjectStore();
  const key = crypto.getRandomValues(new Uint8Array(32));
  const a = await newDeviceKeys();
  const opened = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, masterKey: key, passphrase: "a long passphrase", ...FAST });
  return { plain, key, a, opened };
}

describe("external key slots", () => {
  it("an external key added on one device lets a new device in with nothing but that key", async () => {
    const { plain, key, a, opened } = await setup();
    const kind = await externalKeyKind("key-id-1");
    expect(kind).toMatch(/^pk:[A-Za-z0-9]{16}$/);
    const prf = prfOf();
    const added = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: opened.seen, newExternalKey: { kind, secret: prf } });
    expect(added.wrote).toBe("anchored");
    expect(added.state!.anchors.has(kind)).toBe(true);

    const b = await newDeviceKeys();
    const joined = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, externalKey: { kind, secret: prf } });
    expect(joined.wrote).toBe("joined");
    expect(eq(joined.keys.keys.get(0), key)).toBe(true);
    // Another key's secret, or this one for a slot it doesn't have, opens nothing.
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), externalKey: { kind, secret: prfOf() } })).rejects.toBeInstanceOf(ExternalKeyRefusedError);
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), externalKey: { kind: await externalKeyKind("other"), secret: prf } })).rejects.toThrow(RosterError);
  });

  it("new epochs reach the key without it, and removing it locks it out of what comes after", async () => {
    const { plain, a, opened } = await setup();
    const kind = await externalKeyKind("key-id-2");
    const prf = prfOf();
    let state = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: opened.seen, newExternalKey: { kind, secret: prf } });
    const b = await newDeviceKeys();
    await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: b, passphrase: "a long passphrase" });
    state = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: state.seen });
    // Removing device b starts epoch 1; the key's slot gets it too.
    const rotated = await removeDevices({ plain, prefix: PREFIX, device: a, opened: state, remove: [b.id] });
    expect(rotated.keys.current).toBe(1);
    const c = await newDeviceKeys();
    const viaKey = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: c, externalKey: { kind, secret: prf } });
    expect(eq(viaKey.keys.keys.get(1), rotated.keys.keys.get(1))).toBe(true);

    // Dropping the key: one write, a new epoch it never gets.
    const reopened = await openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: a, seen: rotated.seen });
    const dropped = await removeDevices({ plain, prefix: PREFIX, device: a, opened: reopened, remove: [], dropExternalKeys: [kind] });
    expect(dropped.keys.current).toBe(2);
    expect(dropped.state!.anchors.has(kind)).toBe(false);
    const { roster } = await readRoster(plain, PREFIX);
    const types = roster!.links.slice(-2).map((l) => l.body.type);
    expect(types).toEqual(["unanchor", "rotate"]);
    expect(Object.keys(roster!.links.at(-1)!.body.slots).some((s) => s === kind)).toBe(false);
    await expect(openLibrary({ plain, prefix: PREFIX, libraryId: LIB, device: await newDeviceKeys(), externalKey: { kind, secret: prf } })).rejects.toThrow(RosterError);
    // The chain still checks out for everyone.
    await verifyRoster(roster!);
  });

  it("an external key's slot takes bytes, a passphrase slot takes text, and the same bytes give the same slot as always", async () => {
    await expect(secretKeys("text", newPrfKdf())).rejects.toThrow(RosterError);
    const k1 = await secretKeys(new Uint8Array(32).fill(1), { name: "prf", salt: "AAAAAAAAAAAAAAAAAAAAAA==", iterations: 0 });
    const k2 = await secretKeys(new Uint8Array(32).fill(1), { name: "prf", salt: "AAAAAAAAAAAAAAAAAAAAAA==", iterations: 0 });
    expect(k1.pub).toBe(k2.pub);
    // Slots made before keep opening: the derivation's fixed bytes never change.
    expect(k1.pub).toBe("5KOoCtRoQgO695f6/AIpwzC5/G07mhiulqODer6nHVE=");
  });
});
