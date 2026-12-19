import { canonical } from "@gonnakeepthis/core";

/**
 * Per-device keys for an end-to-end encrypted library: who is in, and the
 * library key of each epoch, sealed for each of them. Modelled on Keybase's
 * per-user keys, adapted to a bucket with no server to trust.
 *
 * Devices
 * - Every device has an X25519 key pair (to receive library keys) and an
 *   Ed25519 key pair (to sign roster links). Private keys are made
 *   non-extractable and never leave the device.
 *
 * Epochs
 * - The library key of epoch n, L_n, is 32 random bytes; epoch 0 is the
 *   master key the library already had (vault.ts), so starting a roster
 *   re-encrypts nothing.
 * - L_n is sealed once per slot: each device ("dev:<id>"), the passphrase
 *   ("pass"), the recovery code ("rec") and each external key ("pk:<id>"):
 *   32 secret bytes a build's extras get from outside the add-on, which
 *   never leave the browser. The passphrase, recovery code and external
 *   keys are slots like devices: each derives an X25519 key pair from its
 *   secret and only the public half is stored, so a new epoch can be
 *   sealed for them without anyone typing them or bringing the key.
 * - Each rotation carries L_{n-1} encrypted under L_n (a key ladder), so a
 *   device that has the newest key can read everything older.
 *
 * The roster chain
 * - An append-only list of links, each naming the hash of the one before,
 *   signed by a device that is in the roster at that point:
 *   genesis (the first device), add (a device joins), rotate (devices are
 *   removed and a new epoch starts), anchor (the passphrase or recovery code
 *   changed, or an external key was added), unanchor (an external key was
 *   removed; a rotate follows it, so it can't open what comes after).
 * - Signatures are what stop a removed device that still holds the bucket's
 *   write key from publishing an epoch of its own: every public key is
 *   public, so anyone could seal a key for everyone.
 * - The first link also carries a MAC under the library's existing master
 *   key, so a device that has only that key (from keys.json, or from before
 *   rosters) can tell the chain was started by a member.
 * - A device joining with the passphrase (or recovery code) checks that the
 *   chain carries an anchor for it: a MAC under a key only that secret
 *   gives. A chain made up from scratch by someone without the secret has
 *   none. A device may add itself (no other device online) when it proves
 *   it holds the current library key: a MAC under a key derived from L_n,
 *   which any member can check.
 *
 * Limits, said plainly
 * - Removing a device protects what is written afterwards, not what it
 *   already had.
 * - Whoever can write the bucket can still delete, or put back an older
 *   roster. Devices that saw a newer one refuse it (they remember its
 *   length); a brand-new device joining in that window cannot tell. A
 *   server in front of the store can refuse anything but appends; an own bucket needs its
 *   access key replaced.
 */

export const ROSTER_FORMAT = "gonnakeepthis-roster";
export const ROSTER_VERSION = 1;

const enc = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const subtle = () => crypto.subtle;

async function sha256(text: string): Promise<string> {
  return b64(new Uint8Array(await subtle().digest("SHA-256", enc.encode(text))));
}

async function hkdf(ikm: Uint8Array, info: string, length = 32): Promise<Uint8Array> {
  const key = await subtle().importKey("raw", buf(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode(info) }, key, length * 8));
}

// ---------- keys ----------

export interface DeviceKeys {
  id: string;
  dh: CryptoKeyPair;
  sig: CryptoKeyPair;
}

/** The public half of a device, as the roster holds it. */
export interface DeviceInfo {
  id: string;
  /** X25519 public key, base64 raw. */
  dh: string;
  /** Ed25519 public key, base64 raw. */
  sig: string;
}

/**
 * New key pairs for this device. Private keys are non-extractable unless
 * `extractable` is asked for, which only a store that cannot keep CryptoKeys
 * does, to export them once into the system's keychain.
 */
export async function newDeviceKeys(options: { extractable?: boolean } = {}): Promise<DeviceKeys> {
  const extractable = options.extractable ?? false;
  const id = [...random(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const dh = (await subtle().generateKey({ name: "X25519" }, extractable, ["deriveBits"])) as CryptoKeyPair;
  const sig = (await subtle().generateKey({ name: "Ed25519" }, extractable, ["sign", "verify"])) as CryptoKeyPair;
  return { id, dh, sig };
}

export async function deviceInfo(keys: DeviceKeys): Promise<DeviceInfo> {
  return {
    id: keys.id,
    dh: b64(new Uint8Array(await subtle().exportKey("raw", keys.dh.publicKey))),
    sig: b64(new Uint8Array(await subtle().exportKey("raw", keys.sig.publicKey))),
  };
}

/** PKCS#8 wrapping of a raw X25519 private key (RFC 8410). */
const X25519_PKCS8 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);

export interface SecretKdf {
  /**
   * "pbkdf2" for a passphrase; "hkdf" for a recovery code (160 random bits
   * need no slow KDF); "prf" for an external key (32 random bytes; the
   * stored name stays).
   */
  name: "pbkdf2" | "hkdf" | "prf";
  salt: string;
  iterations: number;
}

export interface SecretKeys {
  dh: CryptoKeyPair;
  pub: string;
  /** Proves knowledge of the secret: anchors the chain for a device joining with it. */
  mac: CryptoKey;
}

export const newPassphraseKdf = (iterations = 600_000): SecretKdf => ({ name: "pbkdf2", salt: b64(random(16)), iterations });
export const newRecoveryKdf = (): SecretKdf => ({ name: "hkdf", salt: b64(random(16)), iterations: 0 });
export const newPrfKdf = (): SecretKdf => ({ name: "prf", salt: b64(random(16)), iterations: 0 });

/** HKDF info for an external key's slot: fixed bytes, as every slot made so far was derived with them. */
const EXTERNAL_KEY_INFO = "gonnakeepthis roster passkey v1";

/** An external key's anchor and slot name, from the id its owner gives it. */
export async function externalKeyKind(id: string): Promise<`pk:${string}`> {
  const h = (await sha256(id)).replace(/[+/=]/g, "").slice(0, 16);
  return `pk:${h}`;
}

/** The slot keys a passphrase, recovery code or external key gives, under its own salt. */
export async function secretKeys(secret: string | Uint8Array, kdf: SecretKdf): Promise<SecretKeys> {
  if ((kdf.name === "prf") !== secret instanceof Uint8Array) throw new RosterError("An external key's slot takes its bytes; a passphrase or code slot takes text.");
  const material =
    secret instanceof Uint8Array ? secret : enc.encode(kdf.name === "pbkdf2" ? secret.normalize("NFC") : secret.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  let root: Uint8Array;
  if (kdf.name === "prf") {
    const k = await subtle().importKey("raw", buf(material), "HKDF", false, ["deriveBits"]);
    root = new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: buf(unb64(kdf.salt)), info: enc.encode(EXTERNAL_KEY_INFO) }, k, 256));
  } else if (kdf.name === "pbkdf2") {
    const k = await subtle().importKey("raw", buf(material), "PBKDF2", false, ["deriveBits"]);
    root = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: buf(unb64(kdf.salt)), iterations: kdf.iterations }, k, 256));
  } else {
    const k = await subtle().importKey("raw", buf(material), "HKDF", false, ["deriveBits"]);
    root = new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: buf(unb64(kdf.salt)), info: enc.encode("gonnakeepthis roster secret v1") }, k, 256));
  }
  const seed = await hkdf(root, "gonnakeepthis roster slot v1");
  const der = new Uint8Array(X25519_PKCS8.length + 32);
  der.set(X25519_PKCS8);
  der.set(seed, X25519_PKCS8.length);
  const privateKey = await subtle().importKey("pkcs8", buf(der), { name: "X25519" }, true, ["deriveBits"]);
  const jwk = await subtle().exportKey("jwk", privateKey);
  const publicKey = await subtle().importKey("jwk", { kty: "OKP", crv: "X25519", x: jwk.x! }, { name: "X25519" }, true, []);
  const pub = b64(new Uint8Array(await subtle().exportKey("raw", publicKey)));
  const mac = await subtle().importKey("raw", buf(await hkdf(root, "gonnakeepthis roster anchor v1")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return { dh: { privateKey, publicKey }, pub, mac };
}

// ---------- sealing ----------

export interface Sealed {
  /** Ephemeral X25519 public key, base64. */
  epk: string;
  iv: string;
  ct: string;
}

async function slotKey(shared: ArrayBuffer, aad: string): Promise<CryptoKey> {
  const k = await hkdf(new Uint8Array(shared), `gonnakeepthis roster seal v1|${aad}`);
  return subtle().importKey("raw", buf(k), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Seals `secret` for the holder of `recipient` (base64 X25519 public key). `aad` names the library, epoch and slot. */
export async function seal(secret: Uint8Array, recipient: string, aad: string): Promise<Sealed> {
  const eph = (await subtle().generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = await subtle().importKey("raw", buf(unb64(recipient)), { name: "X25519" }, true, []);
  const shared = await subtle().deriveBits({ name: "X25519", public: pub }, eph.privateKey, 256);
  const iv = random(12);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: enc.encode(aad) }, await slotKey(shared, aad), buf(secret));
  return { epk: b64(new Uint8Array(await subtle().exportKey("raw", eph.publicKey))), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function open(sealed: Sealed, privateKey: CryptoKey, aad: string): Promise<Uint8Array> {
  const epk = await subtle().importKey("raw", buf(unb64(sealed.epk)), { name: "X25519" }, true, []);
  const shared = await subtle().deriveBits({ name: "X25519", public: epk }, privateKey, 256);
  return new Uint8Array(
    await subtle().decrypt({ name: "AES-GCM", iv: buf(unb64(sealed.iv)), additionalData: enc.encode(aad) }, await slotKey(shared, aad), buf(unb64(sealed.ct))),
  );
}

async function ladderKey(key: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("raw", buf(await hkdf(key, "gonnakeepthis roster ladder v1")), "AES-GCM", false, ["encrypt", "decrypt"]);
}

// ---------- the chain ----------

export type AnchorKind = "pass" | "rec" | `pk:${string}`;
export type SlotId = `dev:${string}` | AnchorKind;

export interface Anchor {
  kind: AnchorKind;
  kdf: SecretKdf;
  /** The slot's public key. */
  pub: string;
}

export type LinkBody =
  | { type: "genesis"; libraryId: string; device: DeviceInfo; epoch: 0; slots: Record<string, Sealed>; anchors: Anchor[] }
  | { type: "add"; device: DeviceInfo; epoch: number; slots: Record<string, Sealed> }
  | { type: "rotate"; epoch: number; remove: string[]; slots: Record<string, Sealed>; ladder: { iv: string; ct: string } }
  | { type: "anchor"; anchor: Anchor; epoch: number; slots: Record<string, Sealed> }
  | { type: "unanchor"; kind: `pk:${string}`; epoch: number; slots: Record<string, Sealed> };

export interface Link {
  n: number;
  /** Hash of the previous link; "" for genesis. */
  prev: string;
  at: string;
  /** Device id of the signer. */
  by: string;
  body: LinkBody;
  /** Ed25519 over the link's content (everything above). */
  sig: string;
  /** Anchor MACs, by anchor kind, over the same content: only the secret's holder can make them. */
  macs?: Partial<Record<AnchorKind, string>>;
  /** Genesis, or a device adding itself: HMAC under a key from the (current) library key. */
  proof?: string;
}

export interface Roster {
  format: typeof ROSTER_FORMAT;
  version: typeof ROSTER_VERSION;
  links: Link[];
}

const content = (l: Pick<Link, "n" | "prev" | "at" | "by" | "body">) => canonical({ n: l.n, prev: l.prev, at: l.at, by: l.by, body: l.body });
export const linkHash = (l: Link) => sha256(canonical(l));

async function hmac(key: CryptoKey, text: string): Promise<string> {
  return b64(new Uint8Array(await subtle().sign("HMAC", key, enc.encode(text))));
}
async function hmacOk(key: CryptoKey, text: string, mac: string): Promise<boolean> {
  try {
    return await subtle().verify("HMAC", key, buf(unb64(mac)), enc.encode(text));
  } catch {
    return false;
  }
}
async function proofKey(libraryKey: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("raw", buf(await hkdf(libraryKey, "gonnakeepthis roster self-add v1")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export const slotAad = (libraryId: string, epoch: number, slot: string) => `${libraryId}|${epoch}|${slot}`;

/** What a chain says, once checked. */
export interface RosterState {
  libraryId: string;
  epoch: number;
  devices: Map<string, DeviceInfo>;
  removed: Set<string>;
  anchors: Map<AnchorKind, { anchor: Anchor; link: number }>;
  /** Hash of the last link; the next link's prev. */
  head: string;
  length: number;
}

export class RosterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RosterError";
  }
}

async function verifySig(device: DeviceInfo, text: string, sig: string): Promise<boolean> {
  try {
    const key = await subtle().importKey("raw", buf(unb64(device.sig)), { name: "Ed25519" }, true, ["verify"]);
    return await subtle().verify("Ed25519", key, buf(unb64(sig)), enc.encode(text));
  } catch {
    return false;
  }
}

/**
 * Checks every link: order, hashes, signatures by a device in the roster at
 * that point, slots for exactly the members, and self-adds' proofs when the
 * epoch key is at hand (`epochKey`). Throws RosterError on the first problem.
 */
export async function verifyRoster(roster: Roster, options: { epochKey?: (epoch: number) => Uint8Array | undefined } = {}): Promise<RosterState> {
  if (roster.format !== ROSTER_FORMAT || roster.version !== ROSTER_VERSION) throw new RosterError("Not a roster this version can read.");
  const links = roster.links;
  if (!links.length || links[0]!.body.type !== "genesis") throw new RosterError("The roster does not start with its first device.");
  const g = links[0]!.body as Extract<LinkBody, { type: "genesis" }>;
  const state: RosterState = { libraryId: g.libraryId, epoch: 0, devices: new Map(), removed: new Set(), anchors: new Map(), head: "", length: 0 };
  for (const [i, link] of links.entries()) {
    if (link.n !== i) throw new RosterError(`Link ${i} is out of order.`);
    if (link.prev !== state.head) throw new RosterError(`Link ${i} does not follow the one before it.`);
    const text = content(link);
    const body = link.body;
    if (body.type === "genesis") {
      if (i !== 0) throw new RosterError("A second first device.");
      if (link.by !== body.device.id || !(await verifySig(body.device, text, link.sig))) throw new RosterError("The first link is not signed by its device.");
      const key0 = options.epochKey?.(0);
      if (key0 !== undefined && !(link.proof && (await hmacOk(await proofKey(key0), text, link.proof))))
        throw new RosterError("The roster was not started by a holder of this library's key.");
      state.devices.set(body.device.id, body.device);
      for (const a of body.anchors) state.anchors.set(a.kind, { anchor: a, link: 0 });
    } else {
      const signer = state.devices.get(link.by);
      const selfAdd = body.type === "add" && body.device.id === link.by;
      if (selfAdd) {
        if (state.devices.has(body.device.id) || state.removed.has(body.device.id)) throw new RosterError(`Link ${i} adds a device that was already in.`);
        if (!(await verifySig(body.device, text, link.sig))) throw new RosterError(`Link ${i} is not signed by the device it adds.`);
        const key = options.epochKey?.(state.epoch);
        if (key !== undefined && !(link.proof && (await hmacOk(await proofKey(key), text, link.proof))))
          throw new RosterError(`Link ${i}: a device added itself without holding the library key.`);
      } else if (!signer || !(await verifySig(signer, text, link.sig))) {
        throw new RosterError(`Link ${i} is not signed by a device in the roster.`);
      }
      if (body.type === "add") {
        if (body.epoch !== state.epoch) throw new RosterError(`Link ${i} adds a device to an old epoch.`);
        if (state.removed.has(body.device.id)) throw new RosterError(`Link ${i} brings back a removed device.`);
        state.devices.set(body.device.id, body.device);
      } else if (body.type === "rotate") {
        if (body.epoch !== state.epoch + 1) throw new RosterError(`Link ${i} skips an epoch.`);
        for (const id of body.remove) {
          if (!state.devices.delete(id)) throw new RosterError(`Link ${i} removes a device that is not in.`);
          state.removed.add(id);
        }
        state.epoch = body.epoch;
      } else if (body.type === "anchor") {
        if (body.epoch !== state.epoch) throw new RosterError(`Link ${i} anchors an old epoch.`);
        state.anchors.set(body.anchor.kind, { anchor: body.anchor, link: i });
      } else if (body.type === "unanchor") {
        if (body.epoch !== state.epoch) throw new RosterError(`Link ${i} drops an external key in an old epoch.`);
        if (!body.kind.startsWith("pk:") || !state.anchors.delete(body.kind)) throw new RosterError(`Link ${i} drops an external key that is not in.`);
      } else {
        throw new RosterError(`Link ${i} is of a kind this version doesn't know. Update the extension.`);
      }
    }
    // Every link that starts or extends an epoch seals it for exactly the slots that should have it.
    const expected = new Set<string>();
    if (body.type === "genesis" || body.type === "rotate") {
      for (const id of state.devices.keys()) expected.add(`dev:${id}`);
      for (const kind of state.anchors.keys()) expected.add(kind);
    } else if (body.type === "add") expected.add(`dev:${body.device.id}`);
    else if (body.type === "anchor") expected.add(body.anchor.kind);
    const got = Object.keys(body.slots);
    if (got.length !== expected.size || !got.every((s) => expected.has(s))) throw new RosterError(`Link ${i} does not seal its key for exactly the right devices.`);
    state.head = await linkHash(link);
    state.length = i + 1;
  }
  return state;
}

/** A device joining with the passphrase or recovery code: is this chain anchored by that secret? */
export async function anchoredBy(roster: Roster, state: RosterState, kind: AnchorKind, secret: SecretKeys): Promise<boolean> {
  const at = state.anchors.get(kind);
  if (!at || at.anchor.pub !== secret.pub) return false;
  const link = roster.links[at.link]!;
  const mac = link.macs?.[kind];
  return !!mac && hmacOk(secret.mac, content(link), mac);
}

/** The current library key and every older one, opened from one slot. */
export async function openKeys(roster: Roster, state: RosterState, slot: string, privateKey: CryptoKey): Promise<Map<number, Uint8Array>> {
  // The newest link that sealed the current epoch for this slot.
  let found: Link | undefined;
  for (const link of roster.links) {
    const epoch = (link.body as { epoch: number }).epoch;
    if (epoch === state.epoch && link.body.slots[slot]) found = link;
  }
  if (!found) throw new RosterError("This device has no key for the current epoch: it was removed, or not added yet.");
  const keys = new Map<number, Uint8Array>();
  let key = await open(found.body.slots[slot]!, privateKey, slotAad(state.libraryId, state.epoch, slot));
  keys.set(state.epoch, key);
  // Down the ladder: each rotation holds the previous epoch's key under its own.
  for (let i = roster.links.length - 1; i >= 0; i--) {
    const body = roster.links[i]!.body;
    if (body.type !== "rotate" || !keys.has(body.epoch)) continue;
    key = new Uint8Array(
      await subtle().decrypt(
        { name: "AES-GCM", iv: buf(unb64(body.ladder.iv)), additionalData: enc.encode(`${state.libraryId}|ladder|${body.epoch}`) },
        await ladderKey(keys.get(body.epoch)!),
        buf(unb64(body.ladder.ct)),
      ),
    );
    keys.set(body.epoch - 1, key);
  }
  return keys;
}

// ---------- writing links ----------

async function sign(keys: DeviceKeys, partial: Omit<Link, "sig">): Promise<Link> {
  const sig = b64(new Uint8Array(await subtle().sign("Ed25519", keys.sig.privateKey, enc.encode(content(partial)))));
  return { ...partial, sig };
}

async function sealAll(key: Uint8Array, libraryId: string, epoch: number, to: Record<string, string>): Promise<Record<string, Sealed>> {
  const out: Record<string, Sealed> = {};
  for (const [slot, pub] of Object.entries(to)) out[slot] = await seal(key, pub, slotAad(libraryId, epoch, slot));
  return out;
}

/**
 * The first link: this device, epoch 0 under the library's existing master
 * key, anchored by the passphrase and (when known) the recovery code.
 */
export async function createRoster(input: {
  libraryId: string;
  device: DeviceKeys;
  masterKey: Uint8Array;
  anchors: Array<{ kind: AnchorKind; kdf: SecretKdf; keys: SecretKeys }>;
  now?: Date;
}): Promise<Roster> {
  const info = await deviceInfo(input.device);
  const anchors: Anchor[] = input.anchors.map((a) => ({ kind: a.kind, kdf: a.kdf, pub: a.keys.pub }));
  const to: Record<string, string> = { [`dev:${info.id}`]: info.dh };
  for (const a of anchors) to[a.kind] = a.pub;
  const body: LinkBody = { type: "genesis", libraryId: input.libraryId, device: info, epoch: 0, slots: await sealAll(input.masterKey, input.libraryId, 0, to), anchors };
  const partial = { n: 0, prev: "", at: (input.now ?? new Date()).toISOString(), by: info.id, body };
  const link = await sign(input.device, partial);
  const macs: Link["macs"] = {};
  for (const a of input.anchors) macs[a.kind] = await hmac(a.keys.mac, content(partial));
  const proof = await hmac(await proofKey(input.masterKey), content(partial));
  return { format: ROSTER_FORMAT, version: ROSTER_VERSION, links: [{ ...link, ...(input.anchors.length ? { macs } : {}), proof }] };
}

function next(roster: Roster, state: RosterState, by: string, body: LinkBody, now?: Date): Omit<Link, "sig"> {
  return { n: state.length, prev: state.head, at: (now ?? new Date()).toISOString(), by, body };
}

/** Adds a device. `approver` signs for it; without one, the new device adds itself, proving it holds the current key. */
export async function addDevice(input: {
  roster: Roster;
  state: RosterState;
  device: DeviceInfo;
  currentKey: Uint8Array;
  signer: DeviceKeys;
  now?: Date;
}): Promise<Roster> {
  const { roster, state, device, currentKey, signer } = input;
  const body: LinkBody = { type: "add", device, epoch: state.epoch, slots: await sealAll(currentKey, state.libraryId, state.epoch, { [`dev:${device.id}`]: device.dh }) };
  const partial = next(roster, state, signer.id, body, input.now);
  const link = await sign(signer, partial);
  const self = signer.id === device.id;
  return { ...roster, links: [...roster.links, self ? { ...link, proof: await hmac(await proofKey(currentKey), content(partial)) } : link] };
}

/** Removes devices and starts a new epoch, sealed for everyone left (and the passphrase and recovery slots). Returns the new key too. */
export async function rotate(input: {
  roster: Roster;
  state: RosterState;
  remove: string[];
  currentKey: Uint8Array;
  signer: DeviceKeys;
  now?: Date;
}): Promise<{ roster: Roster; key: Uint8Array }> {
  const { roster, state, currentKey, signer } = input;
  const epoch = state.epoch + 1;
  const key = random(32);
  const to: Record<string, string> = {};
  for (const [id, d] of state.devices) if (!input.remove.includes(id)) to[`dev:${id}`] = d.dh;
  for (const [kind, { anchor }] of state.anchors) to[kind] = anchor.pub;
  const iv = random(12);
  const ladder = await subtle().encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: enc.encode(`${state.libraryId}|ladder|${epoch}`) }, await ladderKey(key), buf(currentKey));
  const body: LinkBody = {
    type: "rotate",
    epoch,
    remove: input.remove,
    slots: await sealAll(key, state.libraryId, epoch, to),
    ladder: { iv: b64(iv), ct: b64(new Uint8Array(ladder)) },
  };
  const link = await sign(signer, next(roster, state, signer.id, body, input.now));
  return { roster: { ...roster, links: [...roster.links, link] }, key };
}

/** A new passphrase or recovery code: its slot gets the current key, and its MAC anchors the chain for devices joining with it. */
export async function reanchor(input: {
  roster: Roster;
  state: RosterState;
  kind: AnchorKind;
  kdf: SecretKdf;
  keys: SecretKeys;
  currentKey: Uint8Array;
  signer: DeviceKeys;
  now?: Date;
}): Promise<Roster> {
  const { roster, state, kind, keys, signer } = input;
  const anchor: Anchor = { kind, kdf: input.kdf, pub: keys.pub };
  const body: LinkBody = { type: "anchor", anchor, epoch: state.epoch, slots: await sealAll(input.currentKey, state.libraryId, state.epoch, { [kind]: keys.pub }) };
  const partial = next(roster, state, signer.id, body, input.now);
  const link = await sign(signer, partial);
  return { ...roster, links: [...roster.links, { ...link, macs: { [kind]: await hmac(keys.mac, content(partial)) } }] };
}

/**
 * Drops an external key's slot. Its sealed copy of the current key stays in
 * the chain, so follow this with rotate() in the same write: the key then
 * opens nothing written afterwards.
 */
export async function unanchor(input: { roster: Roster; state: RosterState; kind: `pk:${string}`; signer: DeviceKeys; now?: Date }): Promise<Roster> {
  const { roster, state, kind, signer } = input;
  if (!state.anchors.has(kind)) throw new RosterError("That key isn't in this library's device list.");
  const body: LinkBody = { type: "unanchor", kind, epoch: state.epoch, slots: {} };
  return { ...roster, links: [...roster.links, await sign(signer, next(roster, state, signer.id, body, input.now))] };
}
