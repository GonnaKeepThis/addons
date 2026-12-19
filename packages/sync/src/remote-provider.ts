import { Capture, type ObjectStore, type StorageProvider } from "@gonnakeepthis/core";
import { fileKey, readManifest, updateManifest } from "./manifest";

/**
 * A StorageProvider backed by any ObjectStore, in the sync layout. The
 * extension itself always works on the local store and syncs; this is for
 * tools that want to read or write the remote library directly (an export
 * from the bucket, a future CLI or web viewer).
 */
export class RemoteStorageProvider implements StorageProvider {
  readonly id: string;

  constructor(
    readonly store: ObjectStore,
    readonly prefix = "gonnakeepthis/",
  ) {
    this.id = `remote:${store.id}/${prefix}`;
  }

  async putFile(contentHash: string, file: Blob): Promise<void> {
    await this.store.put(fileKey(this.prefix, contentHash), file);
  }

  async getFile(contentHash: string): Promise<Blob | undefined> {
    return (await this.store.get(fileKey(this.prefix, contentHash)))?.body;
  }

  async deleteFile(contentHash: string): Promise<void> {
    await this.store.delete(fileKey(this.prefix, contentHash));
  }

  async putCapture(capture: Capture): Promise<void> {
    const valid = Capture.parse(capture);
    await updateManifest(this.store, this.prefix, (m) => {
      m.captures.set(valid.id, valid);
      m.tombstones.delete(valid.id);
    });
  }

  async getCapture(id: string): Promise<Capture | undefined> {
    return (await readManifest(this.store, this.prefix)).manifest.captures.get(id);
  }

  /** Newest first, like the local store. */
  async listCaptures(): Promise<Capture[]> {
    const { manifest } = await readManifest(this.store, this.prefix);
    return [...manifest.captures.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async deleteCapture(id: string): Promise<void> {
    await updateManifest(this.store, this.prefix, (m) => {
      if (m.captures.delete(id)) m.tombstones.set(id, new Date().toISOString());
    });
  }
}
