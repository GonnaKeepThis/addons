/**
 * A flat key/value blob store: the lowest layer a remote backend has to offer.
 * S3-compatible services implement it directly; WebDAV or a cloud drive could
 * too. Sync and the remote storage provider are written against this, never
 * against a vendor SDK.
 */
export interface ObjectInfo {
  key: string;
  size: number;
  /** Opaque version tag, quotes included as the server sent it. */
  etag?: string;
  /** ISO 8601. */
  lastModified?: string;
}

export interface StoredObject {
  body: Blob;
  etag?: string;
}

export interface PutOptions {
  contentType?: string;
  /** Write only if the object still has this ETag. */
  ifMatch?: string;
  /** "*" means write only if the object does not exist yet. */
  ifNoneMatch?: "*";
}

export interface ObjectStore {
  readonly id: string;
  get(key: string): Promise<StoredObject | undefined>;
  head(key: string): Promise<ObjectInfo | undefined>;
  put(key: string, body: Blob | string, options?: PutOptions): Promise<{ etag?: string }>;
  delete(key: string): Promise<void>;
  /** Every object whose key starts with the prefix, in key order. */
  list(prefix: string): Promise<ObjectInfo[]>;
}

/** A conditional write lost against another writer. Re-read and retry. */
/**
 * A weak ETag (W/"...") names the same version as its strong form. Cloudflare turns ETags weak
 * when it compresses a text or JSON response on the way, and If-Match compares strongly, so a
 * weak ETag sent back would be refused forever. Every store hands out the strong form.
 */
export function strongEtag(etag: string | null | undefined): string | undefined {
  if (!etag) return undefined;
  return etag.startsWith("W/") ? etag.slice(2) : etag;
}

export class PreconditionFailedError extends Error {
  constructor(key: string) {
    super(`${key} changed since it was read`);
    this.name = "PreconditionFailedError";
  }
}

/**
 * The store will not take this file, and trying another one would end the
 * same way: the library is full, or it is read-only. Not a fault: sync
 * leaves the picture on this device and carries on with everything else.
 */
export class UploadRefusedError extends Error {
  constructor(
    readonly reason: "full" | "read-only",
    message: string,
  ) {
    super(message);
    this.name = "UploadRefusedError";
  }
}
