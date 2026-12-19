import { type ObjectInfo, type ObjectStore, type PutOptions, PreconditionFailedError, type StoredObject } from "@gonnakeepthis/core";

/** In-memory ObjectStore with real ETag and conditional-write behaviour. For tests. */
export class MemoryObjectStore implements ObjectStore {
  readonly id = "memory";
  readonly objects = new Map<string, { body: Blob; etag: string; lastModified: string }>();
  /** Every call, for assertions on request counts. */
  readonly calls: string[] = [];
  #version = 0;
  now: () => Date = () => new Date();

  async get(key: string): Promise<StoredObject | undefined> {
    this.calls.push(`GET ${key}`);
    const o = this.objects.get(key);
    return o ? { body: o.body, etag: o.etag } : undefined;
  }

  async head(key: string): Promise<ObjectInfo | undefined> {
    this.calls.push(`HEAD ${key}`);
    const o = this.objects.get(key);
    return o ? { key, size: o.body.size, etag: o.etag, lastModified: o.lastModified } : undefined;
  }

  async put(key: string, body: Blob | string, options: PutOptions = {}): Promise<{ etag?: string }> {
    this.calls.push(`PUT ${key}`);
    const existing = this.objects.get(key);
    if (options.ifNoneMatch === "*" && existing) throw new PreconditionFailedError(key);
    if (options.ifMatch && existing?.etag !== options.ifMatch) throw new PreconditionFailedError(key);
    const etag = `"v${++this.#version}"`;
    const blob = typeof body === "string" ? new Blob([body], { type: options.contentType ?? "text/plain" }) : body;
    this.objects.set(key, { body: blob, etag, lastModified: this.now().toISOString() });
    return { etag };
  }

  async delete(key: string): Promise<void> {
    this.calls.push(`DELETE ${key}`);
    this.objects.delete(key);
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    this.calls.push(`LIST ${prefix}`);
    return [...this.objects]
      .filter(([k]) => k.startsWith(prefix))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, o]) => ({ key, size: o.body.size, etag: o.etag, lastModified: o.lastModified }));
  }
}
