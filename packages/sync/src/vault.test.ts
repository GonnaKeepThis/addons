import { saveDraft } from "@gonnakeepthis/core";
import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import {
  changePassphrase,
  EncryptedObjectStore,
  fileKey,
  isEncrypted,
  keysKey,
  manifestKey,
  MemoryObjectStore,
  MemorySyncBaseStore,
  StaleEpochError,
  UnknownEpochError,
  syncLibrary,
  unlockVault,
  VaultMismatchError,
  WrongPassphraseError,
} from "./index";

const PREFIX = "gonnakeepthis/";
const FAST = { iterations: 100_000, manifestKey: manifestKey(PREFIX) };
const HASH = "ab".repeat(32);

async function vault(inner = new MemoryObjectStore(), passphrase = "correct horse") {
  const key = await unlockVault(inner, PREFIX, passphrase, FAST);
  return { inner, key, store: new EncryptedObjectStore(inner, key) };
}

const text = async (o: { body: Blob } | undefined) => o && (await o.body.text());
const raw = (inner: MemoryObjectStore) =>
  Promise.all([...inner.objects.entries()].map(async ([k, o]) => [k, new Uint8Array(await o.body.arrayBuffer())] as const));

describe("encrypted remote library", () => {
  it("round-trips objects while the server sees neither content nor file hashes", async () => {
    const { inner, store } = await vault();
    await store.put(manifestKey(PREFIX), '{"secret":"sure jan"}', { contentType: "application/json" });
    await store.put(fileKey(PREFIX, HASH), new Blob(["GIF89a pixels"], { type: "image/gif" }), { contentType: "image/gif" });

    expect(await text(await store.get(manifestKey(PREFIX)))).toBe('{"secret":"sure jan"}');
    expect(await text(await store.get(fileKey(PREFIX, HASH)))).toBe("GIF89a pixels");
    expect((await store.list(`${PREFIX}files/`)).map((o) => o.key)).toEqual([fileKey(PREFIX, HASH)]);
    expect(await store.head(fileKey(PREFIX, HASH))).toMatchObject({ key: fileKey(PREFIX, HASH) });

    const decoder = new TextDecoder();
    for (const [key, bytes] of await raw(inner)) {
      expect(key).not.toContain(HASH);
      if (key === keysKey(PREFIX)) continue;
      expect(decoder.decode(bytes)).not.toMatch(/sure jan|GIF89a/);
      expect(inner.objects.get(key)!.body.type).not.toBe("image/gif");
    }
    expect(await isEncrypted(inner, PREFIX)).toBe(true);
  });

  it("unlocks with the passphrase on another browser, refuses a wrong one, and survives a passphrase change", async () => {
    const { inner, key, store } = await vault();
    await store.put("gonnakeepthis/x.json", "hello");
    const again = await unlockVault(inner, PREFIX, "correct horse", FAST);
    expect(again).toBe(key);
    await expect(unlockVault(inner, PREFIX, "wrong horse", FAST)).rejects.toBeInstanceOf(WrongPassphraseError);

    await changePassphrase(inner, PREFIX, key, "battery staple", 100_000);
    await expect(unlockVault(inner, PREFIX, "correct horse", FAST)).rejects.toBeInstanceOf(WrongPassphraseError);
    const next = await unlockVault(inner, PREFIX, "battery staple", FAST);
    expect(await text(await new EncryptedObjectStore(inner, next).get("gonnakeepthis/x.json"))).toBe("hello");
  });

  it("detects an object moved or replaced by the server", async () => {
    const { inner, store } = await vault();
    await store.put(manifestKey(PREFIX), "new");
    await store.put(`${PREFIX}old.json`, "old");
    inner.objects.set(manifestKey(PREFIX), inner.objects.get(`${PREFIX}old.json`)!);
    await expect(store.get(manifestKey(PREFIX))).rejects.toBeInstanceOf(VaultMismatchError);
  });

  it("never encrypts over an existing plain library, and a plain client cannot read an encrypted one", async () => {
    const inner = new MemoryObjectStore();
    await inner.put(manifestKey(PREFIX), "{}");
    await expect(unlockVault(inner, PREFIX, "correct horse", FAST)).rejects.toBeInstanceOf(VaultMismatchError);

    const { inner: sealed, store } = await vault();
    const idb = new IDBFactory();
    const local = new LocalStorageProvider({ name: "plain", indexedDB: idb, IDBKeyRange });
    await syncLibrary({ local: new LocalStorageProvider({ name: "w", indexedDB: idb, IDBKeyRange }), remote: store, base: new MemorySyncBaseStore(), prefix: PREFIX });
    await expect(syncLibrary({ local, remote: sealed, base: new MemorySyncBaseStore(), prefix: PREFIX })).rejects.toThrow(/not valid JSON/);
  });

  it("syncs two browsers through it, files included", async () => {
    const { inner, key } = await vault();
    const browser = (name: string) => {
      const idb = new IDBFactory();
      return { local: new LocalStorageProvider({ name, indexedDB: idb, IDBKeyRange }), base: new MemorySyncBaseStore() };
    };
    const a = browser("a");
    const b = browser("b");
    const { capture } = await saveDraft(
      {
        file: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])]),
        source: { site: "reddit", permalink: "https://reddit.com/r/x/1", originalMediaUrl: "https://i.redd.it/1.png", nsfw: false },
        context: { postTitle: "private title", replies: [] },
      },
      a.local,
    );
    await syncLibrary({ ...a, remote: new EncryptedObjectStore(inner, key), prefix: PREFIX });
    const keyOnB = await unlockVault(inner, PREFIX, "correct horse", FAST);
    await syncLibrary({ ...b, remote: new EncryptedObjectStore(inner, keyOnB), prefix: PREFIX });
    expect((await b.local.getCapture(capture.id))?.context.postTitle).toBe("private title");
    expect(await b.local.getFile(capture.contentHash)).toBeDefined();
    expect([...inner.objects.keys()].some((k) => k.includes(capture.contentHash))).toBe(false);
    const again = await syncLibrary({ ...b, remote: new EncryptedObjectStore(inner, keyOnB), prefix: PREFIX });
    expect(again.unchanged).toBe(true);
  });
});

describe("library keys by epoch", () => {
  const k = (n: number) => new Uint8Array(32).fill(n + 1);
  const b64k = (u: Uint8Array) => btoa(String.fromCharCode(...u));

  it("epoch 0 is today's layout; later epochs read older objects; names keep one object", async () => {
    const inner = new MemoryObjectStore();
    const v0 = new EncryptedObjectStore(inner, b64k(k(0)));
    await v0.put(`${PREFIX}files/${HASH}`, "old file");
    await v0.put(`${PREFIX}manifest.json`, "{}");
    const v1 = new EncryptedObjectStore(inner, { current: 1, keys: new Map([[0, k(0)], [1, k(1)]]) });
    expect(await text(await v1.get(`${PREFIX}files/${HASH}`))).toBe("old file");
    // The old manifest is not trusted once a newer key exists.
    await expect(v1.get(`${PREFIX}manifest.json`)).rejects.toThrow(StaleEpochError);
    await v1.put(`${PREFIX}manifest.json`, '{"n":1}');
    await v1.put(`${PREFIX}files/${HASH}`, "same name");
    expect((await inner.list(PREFIX)).length).toBe(2);
    const head = new Uint8Array(await (await inner.get(`${PREFIX}manifest.json`))!.body.arrayBuffer()).slice(0, 4);
    expect(new TextDecoder().decode(head)).toBe("GKE2");
    expect(await text(await v1.get(`${PREFIX}manifest.json`))).toBe('{"n":1}');
    expect((await v1.list(PREFIX)).map((o) => o.key)).toContain(`${PREFIX}files/${HASH}`);
    // A device left at epoch 0 (removed, or not yet updated) cannot read epoch 1.
    await expect(v0.get(`${PREFIX}manifest.json`)).rejects.toThrow(UnknownEpochError);
    await expect(v0.get(`${PREFIX}files/${HASH}`)).rejects.toThrow(UnknownEpochError);
  });

  it("a manifest written under an old key after rotation is refused", async () => {
    const inner = new MemoryObjectStore();
    const removed = new EncryptedObjectStore(inner, b64k(k(0)));
    await removed.put(`${PREFIX}manifest.json`, "evil");
    const v1 = new EncryptedObjectStore(inner, { current: 1, keys: new Map([[0, k(0)], [1, k(1)]]) });
    await expect(v1.get(`${PREFIX}manifest.json`)).rejects.toThrow(StaleEpochError);
  });
});
