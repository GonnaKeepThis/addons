import { describe, expect, it } from "vitest";
import {
  addDevice,
  anchoredBy,
  createRoster,
  deviceInfo,
  newDeviceKeys,
  newPassphraseKdf,
  newRecoveryKdf,
  open,
  openKeys,
  reanchor,
  rotate,
  type Roster,
  RosterError,
  type RosterState,
  seal,
  secretKeys,
  verifyRoster,
} from "./roster";

const LIB = "lib-1";
const master = () => crypto.getRandomValues(new Uint8Array(32));
const passKdf = newPassphraseKdf(1000);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

async function start() {
  const a = await newDeviceKeys();
  const key = master();
  const pass = await secretKeys("correct horse battery", passKdf);
  const recKdf = newRecoveryKdf();
  const rec = await secretKeys("ABCD-EFGH-IJKL", recKdf);
  const roster = await createRoster({
    libraryId: LIB,
    device: a,
    masterKey: key,
    anchors: [
      { kind: "pass", kdf: passKdf, keys: pass },
      { kind: "rec", kdf: recKdf, keys: rec },
    ],
  });
  return { a, key, pass, rec, recKdf, roster, state: await verifyRoster(roster) };
}

const clone = (r: Roster): Roster => JSON.parse(JSON.stringify(r));

describe("seal", () => {
  it("opens only with the right key and the same aad", async () => {
    const d = await newDeviceKeys();
    const info = await deviceInfo(d);
    const secret = master();
    const s = await seal(secret, info.dh, "x|0|dev");
    expect(same(await open(s, d.dh.privateKey, "x|0|dev"), secret)).toBe(true);
    await expect(open(s, d.dh.privateKey, "x|1|dev")).rejects.toThrow();
    const other = await newDeviceKeys();
    await expect(open(s, other.dh.privateKey, "x|0|dev")).rejects.toThrow();
  });

  it("the same secret gives the same slot keys; the recovery code ignores case and dashes", async () => {
    const k = newRecoveryKdf();
    const x = await secretKeys("abcd-efgh", k);
    const y = await secretKeys("ABCDEFGH", k);
    expect(x.pub).toBe(y.pub);
    expect((await secretKeys("abcd-efgi", k)).pub).not.toBe(x.pub);
  });
});

describe("roster", () => {
  it("genesis: the device and both secrets open epoch 0, which is the existing master key", async () => {
    const { a, key, pass, rec, roster, state } = await start();
    expect(state.epoch).toBe(0);
    expect([...state.devices.keys()]).toEqual([a.id]);
    expect(same((await openKeys(roster, state, `dev:${a.id}`, a.dh.privateKey)).get(0)!, key)).toBe(true);
    expect(same((await openKeys(roster, state, "pass", pass.dh.privateKey)).get(0)!, key)).toBe(true);
    expect(same((await openKeys(roster, state, "rec", rec.dh.privateKey)).get(0)!, key)).toBe(true);
    expect(await anchoredBy(roster, state, "pass", pass)).toBe(true);
    expect(await anchoredBy(roster, state, "rec", rec)).toBe(true);
    expect(await anchoredBy(roster, state, "pass", await secretKeys("wrong passphrase!", passKdf))).toBe(false);
  });

  it("a chain made up from scratch is not anchored by the real passphrase", async () => {
    const { pass } = await start();
    const thief = await newDeviceKeys();
    const fake = await createRoster({
      libraryId: LIB,
      device: thief,
      masterKey: master(),
      anchors: [{ kind: "pass", kdf: passKdf, keys: await secretKeys("thief's own", passKdf) }],
    });
    const state = await verifyRoster(fake);
    expect(await anchoredBy(fake, state, "pass", pass)).toBe(false);
    // Copying the real public key in without the MAC does not help either.
    const forged = clone(fake);
    const g = forged.links[0]!.body as { anchors: Array<{ pub: string }> };
    g.anchors[0]!.pub = pass.pub;
    await expect(verifyRoster(forged)).rejects.toThrow(RosterError); // signature broke
  });

  it("a device approved by another opens the current key", async () => {
    const { a, key, roster, state } = await start();
    const b = await newDeviceKeys();
    const r2 = await addDevice({ roster, state, device: await deviceInfo(b), currentKey: key, signer: a });
    const s2 = await verifyRoster(r2);
    expect(s2.devices.size).toBe(2);
    expect(same((await openKeys(r2, s2, `dev:${b.id}`, b.dh.privateKey)).get(0)!, key)).toBe(true);
  });

  it("a device adds itself only when it holds the current key", async () => {
    const { key, roster, state } = await start();
    const b = await newDeviceKeys();
    const info = await deviceInfo(b);
    const ok = await addDevice({ roster, state, device: info, currentKey: key, signer: b });
    await expect(verifyRoster(ok, { epochKey: () => key })).resolves.toBeTruthy();
    const bad = await addDevice({ roster, state, device: info, currentKey: master(), signer: b });
    await expect(verifyRoster(bad, { epochKey: () => key })).rejects.toThrow(/without holding/);
  });

  it("removing a device: a new epoch it cannot open, older ones for everyone left", async () => {
    const { a, key, pass, roster, state } = await start();
    const b = await newDeviceKeys();
    const c = await newDeviceKeys();
    let r = await addDevice({ roster, state, device: await deviceInfo(b), currentKey: key, signer: a });
    r = await addDevice({ roster: r, state: await verifyRoster(r), device: await deviceInfo(c), currentKey: key, signer: a });
    const { roster: r2, key: k1 } = await rotate({ roster: r, state: await verifyRoster(r), remove: [b.id], currentKey: key, signer: a });
    const s2 = await verifyRoster(r2);
    expect(s2.epoch).toBe(1);
    expect(s2.removed.has(b.id)).toBe(true);
    await expect(openKeys(r2, s2, `dev:${b.id}`, b.dh.privateKey)).rejects.toThrow(RosterError);
    for (const [slot, priv] of [
      [`dev:${c.id}`, c.dh.privateKey],
      ["pass", pass.dh.privateKey],
    ] as const) {
      const keys = await openKeys(r2, s2, slot, priv);
      expect(same(keys.get(1)!, k1)).toBe(true);
      expect(same(keys.get(0)!, key)).toBe(true);
    }
    // Two rotations: the ladder reaches back to 0.
    const { roster: r3, key: k2 } = await rotate({ roster: r2, state: s2, remove: [], currentKey: k1, signer: c });
    const s3 = await verifyRoster(r3);
    const keys = await openKeys(r3, s3, `dev:${a.id}`, a.dh.privateKey);
    expect([2, 1, 0].map((e) => same(keys.get(e)!, [k2, k1, key][2 - e]!))).toEqual([true, true, true]);
  });

  it("a removed device cannot sign a rotation of its own, nor come back", async () => {
    const { a, key, roster, state } = await start();
    const b = await newDeviceKeys();
    const bInfo = await deviceInfo(b);
    const r = await addDevice({ roster, state, device: bInfo, currentKey: key, signer: a });
    const { roster: r2, key: k1 } = await rotate({ roster: r, state: await verifyRoster(r), remove: [b.id], currentKey: key, signer: a });
    const s2 = await verifyRoster(r2);
    // b forges a rotation removing a, signed by itself.
    const forged = await rotate({ roster: r2, state: { ...s2, devices: new Map([...s2.devices, [b.id, bInfo]]) }, remove: [a.id], currentKey: key, signer: b });
    await expect(verifyRoster(forged.roster)).rejects.toThrow(/not signed by a device in the roster/);
    // b re-adds itself (it still has epoch 0's key, but not epoch 1's).
    const back = await addDevice({ roster: r2, state: s2, device: bInfo, currentKey: key, signer: b });
    await expect(verifyRoster(back, { epochKey: () => k1 })).rejects.toThrow(RosterError);
    // Even signed by a, a removed device stays out.
    const viaA = await addDevice({ roster: r2, state: s2, device: bInfo, currentKey: k1, signer: a });
    await expect(verifyRoster(viaA)).rejects.toThrow(/removed device/);
  });

  it("tampering anywhere is caught", async () => {
    const { a, key, roster, state } = await start();
    const b = await newDeviceKeys();
    const r = await addDevice({ roster, state, device: await deviceInfo(b), currentKey: key, signer: a });
    const t1 = clone(r);
    t1.links[1]!.at = "2000-01-01T00:00:00.000Z";
    await expect(verifyRoster(t1)).rejects.toThrow(/not signed/);
    const t2 = clone(r);
    t2.links[0]!.at = "2000-01-01T00:00:00.000Z";
    await expect(verifyRoster(t2)).rejects.toThrow(RosterError);
    const t3 = clone(r);
    t3.links[1]!.prev = "nope";
    await expect(verifyRoster(t3)).rejects.toThrow(/does not follow/);
    const t4 = clone(r);
    t4.links.splice(0, 1);
    await expect(verifyRoster(t4)).rejects.toThrow(RosterError);
    // A rotation that leaves a member without a slot is refused.
    const { roster: r2 } = await rotate({ roster: r, state: await verifyRoster(r), remove: [], currentKey: key, signer: a });
    const t5 = clone(r2);
    delete t5.links[2]!.body.slots[`dev:${b.id}`];
    await expect(verifyRoster(t5)).rejects.toThrow(RosterError);
  });

  it("a new passphrase re-anchors the chain and gets the current key; the old one no longer anchors", async () => {
    const { a, key, pass, roster, state } = await start();
    const kdf2 = newPassphraseKdf(1000);
    const pass2 = await secretKeys("a brand new passphrase", kdf2);
    const r = await reanchor({ roster, state, kind: "pass", kdf: kdf2, keys: pass2, currentKey: key, signer: a });
    const s = await verifyRoster(r);
    expect(await anchoredBy(r, s, "pass", pass2)).toBe(true);
    expect(await anchoredBy(r, s, "pass", pass)).toBe(false);
    expect(same((await openKeys(r, s, "pass", pass2.dh.privateKey)).get(0)!, key)).toBe(true);
    // The next rotation seals for the new passphrase, not the old one.
    const { roster: r2, key: k1 } = await rotate({ roster: r, state: s, remove: [], currentKey: key, signer: a });
    const s2: RosterState = await verifyRoster(r2);
    expect(same((await openKeys(r2, s2, "pass", pass2.dh.privateKey)).get(1)!, k1)).toBe(true);
    await expect(openKeys(r2, s2, "pass", pass.dh.privateKey)).rejects.toThrow();
  });
});

describe("genesis proof", () => {
  it("a chain started without the master key fails for a device that has it", async () => {
    const { key, roster } = await start();
    await expect(verifyRoster(roster, { epochKey: () => key })).resolves.toBeTruthy();
    const thief = await newDeviceKeys();
    const fake = await createRoster({ libraryId: LIB, device: thief, masterKey: master(), anchors: [] });
    await expect(verifyRoster(fake, { epochKey: (e) => (e === 0 ? key : undefined) })).rejects.toThrow(/not started by a holder/);
  });
});
