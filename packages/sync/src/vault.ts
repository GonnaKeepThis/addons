import { type ObjectInfo, type ObjectStore, PreconditionFailedError, type PutOptions, type StoredObject } from "@gonnakeepthis/core";
import { z } from "zod";
import { normalizePrefix } from "./manifest";

/**
 * End-to-end encryption for a remote library. A decorator over any
 * ObjectStore: sync and the remote provider are unchanged, and the bucket
 * (or any server in between) only ever sees ciphertext.
 *
 * Keys
 * - A random 256-bit master key per remote library, made when the library
 *   is created. It never leaves the browser unwrapped.
 * - `<prefix>keys.json` holds the master key wrapped (AES-GCM) under a key
 *   derived from the user's passphrase (PBKDF2-SHA256, 600k iterations,
 *   random salt). Changing the passphrase rewraps it; nothing is
 *   re-encrypted. A wrong passphrase fails the GCM tag check.
 * - Optionally (`recovery`), a second wrap under a recovery code, for a
 *   forgotten passphrase. Rewrapping under a new passphrase keeps it.
 * - HKDF splits the master key into a content key (AES-256-GCM) and a name
 *   key (AES-256-CBC).
 *
 * Objects
 * - Per-device keys (roster.ts) rotate the library key; epoch 0 is the
 *   master key above. Objects of later epochs are "GKE2" + epoch + IV +
 *   ciphertext; manifest-like objects must be of the current epoch.
 * - Body: "GKE1" + 12-byte random IV + AES-GCM ciphertext, with the object's
 *   plaintext key as additional data, so the server cannot pass one object
 *   off as another. It does not stop an older version of the same object
 *   (an old manifest) being served again: the manifest's `seq`, checked
 *   against what each device saw last (sync.ts RollbackError), does.
 * - Names: a file is named by its SHA-256, which would let anyone with the
 *   bucket check whether you hold a known image. Each such name is
 *   encrypted deterministically (AES-CBC, zero IV, under the name key), so
 *   equal files still share one object and listings can be mapped back.
 *
 * What still shows: object count and sizes (roughly, file sizes), and when
 * syncs happen. ETags are the server's own over ciphertext, so conditional
 * writes keep working.
 */

export const VAULT_FORMAT = "gonnakeepthis-keys";
const MAGIC = new TextEncoder().encode("GKE1");
const DEFAULT_ITERATIONS = 600_000;
/** For a new library or a new passphrase. */
export const MIN_NEW_PASSPHRASE = 12;

const KeysJson = z.object({
  format: z.literal(VAULT_FORMAT),
  version: z.literal(1),
  kdf: z.object({ name: z.literal("PBKDF2-SHA256"), iterations: z.number().int().min(100_000), salt: z.string() }),
  wrapped: z.object({ iv: z.string(), key: z.string() }),
  /**
   * Optional second copy of the master key, wrapped under a key derived
   * (HKDF-SHA256, info "gonnakeepthis recovery vault v1") from a recovery
   * code: 160 random bits, so no slow KDF is needed. Readers that don't know
   * this field ignore it.
   */
  recovery: z.object({ iv: z.string(), key: z.string() }).optional(),
});

export class WrongPassphraseError extends Error {
  constructor() {
    super("Wrong passphrase for this encrypted library.");
    this.name = "WrongPassphraseError";
  }
}

export class VaultMismatchError extends Error {}

export const keysKey = (prefix: string) => `${normalizePrefix(prefix)}keys.json`;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
/** WebCrypto wants a plain ArrayBuffer-backed view. */
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;

async function passphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Whether the remote library under this prefix is encrypted. */
export async function isEncrypted(inner: ObjectStore, prefix: string): Promise<boolean> {
  return (await inner.head(keysKey(prefix))) !== undefined;
}

async function readKeys(inner: ObjectStore, prefix: string) {
  const object = await inner.get(keysKey(prefix));
  if (!object) return undefined;
  const parsed = KeysJson.safeParse(JSON.parse(await object.body.text()));
  if (!parsed.success) throw new VaultMismatchError(`${keysKey(prefix)} is not a GonnaKeepThis key file.`);
  return parsed.data;
}

/**
 * Unlocks the encrypted library under `prefix`, or creates its key when
 * there is no library there yet. Refuses to encrypt over a library that
 * already exists unencrypted, since that would make it unreadable.
 * Returns the master key (base64) for the caller to keep on this device.
 */
export async function unlockVault(
  inner: ObjectStore,
  prefix: string,
  passphrase: string,
  options: { iterations?: number; manifestKey: string },
): Promise<string> {
  const keys = await readKeys(inner, prefix);
  if (keys) {
    const kek = await passphraseKey(passphrase, unb64(keys.kdf.salt), keys.kdf.iterations);
    try {
      const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(unb64(keys.wrapped.iv)) }, kek, buf(unb64(keys.wrapped.key)));
      return b64(new Uint8Array(raw));
    } catch {
      throw new WrongPassphraseError();
    }
  }
  if (await inner.head(options.manifestKey)) {
    throw new VaultMismatchError("This bucket already holds an unencrypted library. Use an empty prefix for an encrypted one.");
  }
  // It is all that stands between whoever holds the bucket and the library (and, with settings sync, paid keys):
  // they can try guesses offline. Existing libraries keep opening with whatever they were made with.
  if (passphrase.length < MIN_NEW_PASSPHRASE) throw new VaultMismatchError(`Use a passphrase of at least ${MIN_NEW_PASSPHRASE} characters, or keep the suggested words.`);
  const master = random(32);
  const salt = random(16);
  const iv = random(12);
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const kek = await passphraseKey(passphrase, salt, iterations);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv) }, kek, buf(master)));
  const body = JSON.stringify({
    format: VAULT_FORMAT,
    version: 1,
    kdf: { name: "PBKDF2-SHA256", iterations, salt: b64(salt) },
    wrapped: { iv: b64(iv), key: b64(wrapped) },
  } satisfies z.infer<typeof KeysJson>);
  // If-None-Match: two browsers creating the library at once cannot end up with two keys.
  await inner.put(keysKey(prefix), body, { contentType: "application/json", ifNoneMatch: "*" });
  return b64(master);
}

/** Rewraps the master key under a new passphrase. The old one stops working; no data is re-encrypted. */
export async function changePassphrase(inner: ObjectStore, prefix: string, masterKey: string, next: string, iterations = DEFAULT_ITERATIONS) {
  if (next.length < MIN_NEW_PASSPHRASE) throw new VaultMismatchError(`Use a passphrase of at least ${MIN_NEW_PASSPHRASE} characters.`);
  await retryOnConflict(() => changePassphraseOnce(inner, prefix, masterKey, next, iterations));
}

/**
 * keys.json is read, changed and written back only if nobody wrote it in
 * between; when someone did, it is read again and the change made on top
 * (each change keeps the other's fields), so nothing is lost.
 */
async function retryOnConflict(write: () => Promise<void>, attempts = 4): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await write();
    } catch (error) {
      if (error instanceof PreconditionFailedError && i < attempts) continue;
      throw error;
    }
  }
}

async function changePassphraseOnce(inner: ObjectStore, prefix: string, masterKey: string, next: string, iterations: number) {
  const object = await inner.get(keysKey(prefix));
  if (!object) throw new VaultMismatchError("No encrypted library here.");
  const salt = random(16);
  const iv = random(12);
  const kek = await passphraseKey(next, salt, iterations);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv) }, kek, buf(unb64(masterKey))));
  const old = KeysJson.safeParse(JSON.parse(await object.body.text()));
  const body = JSON.stringify({
    format: VAULT_FORMAT,
    version: 1,
    kdf: { name: "PBKDF2-SHA256", iterations, salt: b64(salt) },
    wrapped: { iv: b64(iv), key: b64(wrapped) },
    ...(old.success && old.data.recovery ? { recovery: old.data.recovery } : {}),
  } satisfies z.infer<typeof KeysJson>);
  await inner.put(keysKey(prefix), body, { contentType: "application/json", ...(object.etag ? { ifMatch: object.etag } : {}) });
}

/** The wrapping key for a recovery code (any case, dashes and spaces ignored). */
async function recoveryKek(code: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(normalizeRecoveryCode(code)), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("gonnakeepthis recovery vault v1") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export const normalizeRecoveryCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Adds or replaces the recovery wrap of the master key. */
export async function setRecoveryWrap(inner: ObjectStore, prefix: string, masterKey: string, code: string): Promise<void> {
  await retryOnConflict(() => setRecoveryWrapOnce(inner, prefix, masterKey, code));
}

async function setRecoveryWrapOnce(inner: ObjectStore, prefix: string, masterKey: string, code: string): Promise<void> {
  const object = await inner.get(keysKey(prefix));
  if (!object) throw new VaultMismatchError("No encrypted library here.");
  const parsed = KeysJson.safeParse(JSON.parse(await object.body.text()));
  if (!parsed.success) throw new VaultMismatchError(`${keysKey(prefix)} is not a GonnaKeepThis key file.`);
  const iv = random(12);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv) }, await recoveryKek(code), buf(unb64(masterKey))));
  const body = JSON.stringify({ ...parsed.data, recovery: { iv: b64(iv), key: b64(wrapped) } } satisfies z.infer<typeof KeysJson>);
  await inner.put(keysKey(prefix), body, { contentType: "application/json", ...(object.etag ? { ifMatch: object.etag } : {}) });
}

/** The master key, opened with a recovery code instead of the passphrase. */
export async function unlockWithRecovery(inner: ObjectStore, prefix: string, code: string): Promise<string> {
  const keys = await readKeys(inner, prefix);
  if (!keys) throw new VaultMismatchError("No encrypted library here.");
  if (!keys.recovery) throw new WrongPassphraseError();
  try {
    const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(unb64(keys.recovery.iv)) }, await recoveryKek(code), buf(unb64(keys.recovery.key)));
    return b64(new Uint8Array(raw));
  } catch {
    throw new WrongPassphraseError();
  }
}

const HASH_NAME = /^(.*\/)?([0-9a-f]{64})$/;
const SEALED_NAME = /^(.*\/)?([0-9a-f]{96})$/;

/**
 * Library keys by epoch (roster.ts): `current` is the one new objects are
 * sealed under; older ones still open what was written before a rotation.
 */
export interface EpochKeys {
  current: number;
  /** Raw library key per epoch; must hold `current` and should hold 0 (file names stay under epoch 0's name key). */
  keys: ReadonlyMap<number, Uint8Array>;
  /**
   * Objects that must be sealed under the current epoch to be trusted: the
   * small mutable ones (manifest, settings, device records) that a removed
   * device, still holding an old key and the bucket's write key, could
   * otherwise replace. Files are named by their hash and checked on read.
   * Default: every ".json" object.
   */
  fresh?: (key: string) => boolean;
}

/** An object sealed under an older epoch where only the current one is trusted. */
export class StaleEpochError extends VaultMismatchError {
  constructor(
    readonly key: string,
    readonly epoch: number,
    readonly current: number,
  ) {
    super(`${key} is sealed under an older library key (epoch ${epoch}, now ${current}).`);
    this.name = "StaleEpochError";
  }
}

/** Sealed under a library key this device does not have: a newer epoch (read the roster again) or one it was removed before. */
export class UnknownEpochError extends VaultMismatchError {
  constructor(
    readonly key: string,
    readonly epoch: number,
  ) {
    super(`${key} is sealed under a library key this device does not have (epoch ${epoch}).`);
    this.name = "UnknownEpochError";
  }
}

const MAGIC2 = new TextEncoder().encode("GKE2");

const contentKey = (raw: Uint8Array) =>
  crypto.subtle
    .importKey("raw", buf(raw), "HKDF", false, ["deriveKey"])
    .then((m) =>
      crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("gonnakeepthis content v1") },
        m,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      ),
    );

export class EncryptedObjectStore implements ObjectStore {
  readonly id: string;
  readonly #inner: ObjectStore;
  readonly #names: Promise<CryptoKey>;
  readonly #epochs: Map<number, Promise<CryptoKey>> = new Map();
  readonly #current: number;
  readonly #fresh: (key: string) => boolean;

  /**
   * `key` as unlockVault returned it (the library before any rotation), or
   * the keys of every epoch the device can open. Epoch 0 objects keep the
   * "GKE1" layout, so builds that predate rosters read them unchanged; later
   * epochs write "GKE2" + epoch (4 bytes, big endian) + IV + ciphertext.
   */
  constructor(inner: ObjectStore, key: string | EpochKeys) {
    this.#inner = inner;
    // A different id from the plain store: a sync base taken in one mode says nothing about the other.
    this.id = `${inner.id}#e2e`;
    const epochs: EpochKeys = typeof key === "string" ? { current: 0, keys: new Map([[0, unb64(key)]]) } : key;
    if (!epochs.keys.has(epochs.current)) throw new VaultMismatchError(`No key for the current epoch ${epochs.current}.`);
    this.#current = epochs.current;
    this.#fresh = epochs.fresh ?? ((k) => k.endsWith(".json"));
    for (const [n, raw] of epochs.keys) this.#epochs.set(n, contentKey(raw));
    // Names stay under epoch 0 so a file keeps one object across rotations (equal files still dedupe).
    const nameRoot = epochs.keys.get(0) ?? epochs.keys.get(epochs.current)!;
    this.#names = crypto.subtle
      .importKey("raw", buf(nameRoot), "HKDF", false, ["deriveKey"])
      .then((m) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("gonnakeepthis names v1") },
          m,
          { name: "AES-CBC", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
      );
  }

  async #sealName(key: string): Promise<string> {
    const m = HASH_NAME.exec(key);
    if (!m) return key;
    const sealed = await crypto.subtle.encrypt({ name: "AES-CBC", iv: new Uint8Array(16) }, await this.#names, buf(unhex(m[2]!)));
    return `${m[1] ?? ""}${hex(new Uint8Array(sealed))}`;
  }

  async #openName(key: string): Promise<string | undefined> {
    const m = SEALED_NAME.exec(key);
    if (!m) return HASH_NAME.test(key) ? undefined : key;
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv: new Uint8Array(16) }, await this.#names, buf(unhex(m[2]!)));
      return `${m[1] ?? ""}${hex(new Uint8Array(plain))}`;
    } catch {
      return undefined;
    }
  }

  async #seal(key: string, body: Blob | string): Promise<Blob> {
    const plain = new Uint8Array(await (typeof body === "string" ? new Blob([body]) : body).arrayBuffer());
    const iv = random(12);
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: buf(iv), additionalData: new TextEncoder().encode(key) },
      await this.#epochs.get(this.#current)!,
      buf(plain),
    );
    if (this.#current === 0) return new Blob([buf(MAGIC), buf(iv), cipher], { type: "application/octet-stream" });
    const epoch = new Uint8Array(4);
    new DataView(epoch.buffer).setUint32(0, this.#current);
    return new Blob([buf(MAGIC2), epoch, buf(iv), cipher], { type: "application/octet-stream" });
  }

  async #open(key: string, sealed: Blob, type: string): Promise<Blob> {
    const bytes = new Uint8Array(await sealed.arrayBuffer());
    const is = (magic: Uint8Array) => magic.every((b, i) => bytes[i] === b);
    let epoch: number;
    let at: number;
    if (bytes.length >= 16 + 12 && is(MAGIC)) [epoch, at] = [0, 4];
    else if (bytes.length >= 20 + 12 && is(MAGIC2)) [epoch, at] = [new DataView(bytes.buffer, bytes.byteOffset + 4, 4).getUint32(0), 8];
    else throw new VaultMismatchError(`${key} is not encrypted by this library.`);
    if (epoch < this.#current && this.#fresh(key)) throw new StaleEpochError(key, epoch, this.#current);
    const content = this.#epochs.get(epoch);
    if (!content) throw new UnknownEpochError(key, epoch);
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.slice(at, at + 12), additionalData: new TextEncoder().encode(key) },
        await content,
        bytes.slice(at + 12),
      );
      return new Blob([plain], { type });
    } catch {
      throw new VaultMismatchError(`${key} failed to decrypt: wrong key, or the object was altered or moved.`);
    }
  }

  async get(key: string): Promise<StoredObject | undefined> {
    const object = await this.#inner.get(await this.#sealName(key));
    if (!object) return undefined;
    const body = await this.#open(key, object.body, key.endsWith(".json") ? "application/json" : "");
    return object.etag ? { body, etag: object.etag } : { body };
  }

  async head(key: string): Promise<ObjectInfo | undefined> {
    const info = await this.#inner.head(await this.#sealName(key));
    return info && { ...info, key };
  }

  async put(key: string, body: Blob | string, options: PutOptions = {}): Promise<{ etag?: string }> {
    // The content type would say what kind of media a file is; it stays generic.
    const { contentType: _hidden, ...rest } = options;
    return this.#inner.put(await this.#sealName(key), await this.#seal(key, body), { ...rest, contentType: "application/octet-stream" });
  }

  async delete(key: string): Promise<void> {
    await this.#inner.delete(await this.#sealName(key));
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    for (const info of await this.#inner.list(prefix)) {
      const key = await this.#openName(info.key);
      if (key !== undefined) out.push({ ...info, key });
    }
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
}
