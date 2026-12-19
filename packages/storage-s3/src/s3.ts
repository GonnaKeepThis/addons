import { type ObjectInfo, type ObjectStore, type PutOptions, PreconditionFailedError, type StoredObject, UploadRefusedError, strongEtag } from "@gonnakeepthis/core";
import { type Credentials, sha256Hex, signRequest, uriEncode } from "./sigv4";
import { parseError, parseListObjectsV2 } from "./xml";

export interface S3Config {
  /** e.g. https://s3.eu-central-1.amazonaws.com, https://<account>.r2.cloudflarestorage.com, http://127.0.0.1:9000 */
  endpoint: string;
  region: string;
  bucket: string;
  /**
   * true: https://endpoint/bucket/key (MinIO, R2, most self-hosted).
   * false: https://bucket.endpoint/key (AWS's preferred form).
   */
  pathStyle: boolean;
  credentials: Credentials;
}

export class S3Error extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "S3Error";
  }
}

/**
 * A PUT the bucket said no to for a reason every other file would hear too:
 * it is full (a storage cap, a quota) or the key may only read. Sync leaves
 * the pictures on this device and carries on with the rest instead of stopping.
 */
export class S3UploadRefusedError extends UploadRefusedError {
  constructor(
    reason: "full" | "read-only",
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(reason, message);
    this.name = "S3UploadRefusedError";
  }
}

/** Which refusals mean "no file will go in", as opposed to a fault worth stopping on. */
export function refusalReason(status: number, code: string | undefined, message: string | undefined): "full" | "read-only" | undefined {
  const text = `${code ?? ""} ${message ?? ""}`;
  // Only a refusal, never a busy or broken service that mentions a quota (429, 5xx), reads as full.
  const refusal = status === 403 || status === 413 || status === 507;
  if (status === 507 || (refusal && /quota|storage ?cap|storage ?limit|insufficient ?storage|bucket is full|exceeded.*storage|storage.*exceeded/i.test(text))) return "full";
  if (status === 403 && code === "AccessDenied") return "read-only";
  return undefined;
}

/** Further than this from the bucket's clock, a signed request is refused (S3 allows 15 minutes). */
const SKEW_LIMIT_MS = 10 * 60_000;

/**
 * An S3-compatible bucket as an ObjectStore. Plain fetch plus SigV4, so it
 * works in a service worker, an extension page or Node 22.
 */
export class S3ObjectStore implements ObjectStore {
  readonly id: string;
  readonly #config: S3Config;
  readonly #fetch: typeof fetch;
  readonly #now: () => Date;
  /** How far the bucket's clock is ahead of this device's, once a refusal showed they disagree. */
  #skewMs = 0;

  constructor(config: S3Config, options: { fetch?: typeof fetch; now?: () => Date } = {}) {
    this.#config = { ...config, endpoint: config.endpoint.replace(/\/+$/, "") };
    // Bound so a bare `fetch` keeps its receiver in browsers.
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#now = options.now ?? (() => new Date());
    this.id = `s3:${this.#config.endpoint}/${config.bucket}`;
  }

  /** The URL for a key, or the bucket itself when key is empty. */
  url(key: string, query: Record<string, string> = {}): URL {
    const { endpoint, bucket, pathStyle } = this.#config;
    const base = new URL(endpoint);
    const path = uriEncode(key, true);
    let url: URL;
    if (pathStyle) {
      url = new URL(`${base.origin}${base.pathname.replace(/\/$/, "")}/${uriEncode(bucket)}/${path}`);
    } else {
      url = new URL(`${base.protocol}//${bucket}.${base.host}${base.pathname.replace(/\/$/, "")}/${path}`);
    }
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    return url;
  }

  async #request(
    method: string,
    url: URL,
    init: { headers?: Record<string, string>; body?: Uint8Array<ArrayBuffer> } = {},
  ): Promise<Response> {
    const payloadHash = init.body ? await sha256Hex(init.body) : undefined;
    const send = async () => {
      const headers = await signRequest({
        method,
        url,
        headers: init.headers ?? {},
        ...(payloadHash ? { payloadHash } : {}),
        region: this.#config.region,
        credentials: this.#config.credentials,
        now: new Date(this.#now().getTime() + this.#skewMs),
      });
      return this.#fetch(url.toString(), {
        method,
        headers,
        ...(init.body ? { body: init.body } : {}),
        // The manifest must never come from the HTTP cache.
        cache: "no-store",
        credentials: "omit",
      });
    };
    const response = await send();
    // A device clock that is off signs requests the bucket refuses (RequestTimeTooSkewed, a bare 403 on HEAD).
    // The bucket says its own time: sign by that from now on, and try this request once more.
    // Some S3-compatible services answer a skewed clock with 400 rather than 403.
    if (response.status !== 403 && response.status !== 400) return response;
    const skew = await this.#skewFrom(response);
    if (skew === undefined) return response;
    await response.body?.cancel().catch(() => undefined);
    this.#skewMs = skew;
    return send();
  }

  /** The bucket's clock minus ours, when a refused response shows they are too far apart; else undefined. */
  async #skewFrom(response: Response): Promise<number | undefined> {
    const ours = this.#now().getTime() + this.#skewMs;
    let server = Date.parse(response.headers.get("date") ?? "");
    if (Number.isNaN(server) && response.headers.get("content-type")?.includes("xml")) {
      const text = await response.clone().text().catch(() => "");
      server = Date.parse(firstServerTime(text) ?? "");
    }
    if (Number.isNaN(server) || Math.abs(server - ours) < SKEW_LIMIT_MS) return undefined;
    return this.#skewMs + (server - ours);
  }

  async #fail(response: Response, what: string): Promise<never> {
    const text = await response.text().catch(() => "");
    const { code, message } = parseError(text);
    throw new S3Error(
      response.status,
      code,
      `${what}: HTTP ${response.status}${code ? ` ${code}` : ""}${message ? ` (${message})` : ""}`,
    );
  }

  async get(key: string): Promise<StoredObject | undefined> {
    const response = await this.#request("GET", this.url(key));
    if (response.status === 404) {
      await response.body?.cancel();
      return undefined;
    }
    if (!response.ok) return this.#fail(response, `GET ${key}`);
    const etag = strongEtag(response.headers.get("etag"));
    const body = await response.blob();
    return etag ? { body, etag } : { body };
  }

  async head(key: string): Promise<ObjectInfo | undefined> {
    const response = await this.#request("HEAD", this.url(key));
    if (response.status === 404) return undefined;
    if (!response.ok) throw new S3Error(response.status, undefined, `HEAD ${key}: HTTP ${response.status}`);
    const etag = strongEtag(response.headers.get("etag"));
    const modified = response.headers.get("last-modified");
    return {
      key,
      size: Number(response.headers.get("content-length") ?? 0),
      ...(etag ? { etag } : {}),
      ...(modified ? { lastModified: new Date(modified).toISOString() } : {}),
    };
  }

  async put(key: string, body: Blob | string, options: PutOptions = {}): Promise<{ etag?: string }> {
    const bytes =
      typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(await body.arrayBuffer());
    const headers: Record<string, string> = {};
    const type = options.contentType ?? (typeof body === "string" ? "text/plain; charset=utf-8" : body.type);
    if (type) headers["content-type"] = type;
    if (options.ifMatch) headers["if-match"] = options.ifMatch;
    if (options.ifNoneMatch) headers["if-none-match"] = options.ifNoneMatch;
    const response = await this.#request("PUT", this.url(key), { headers, body: bytes });
    // 409 is what some services send when a conditional write races another.
    if (response.status === 412 || (response.status === 409 && (options.ifMatch || options.ifNoneMatch))) {
      await response.body?.cancel();
      throw new PreconditionFailedError(key);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const { code, message } = parseError(text);
      const line = `PUT ${key}: HTTP ${response.status}${code ? ` ${code}` : ""}${message ? ` (${message})` : ""}`;
      const reason = refusalReason(response.status, code, message);
      if (reason) throw new S3UploadRefusedError(reason, response.status, code, line);
      throw new S3Error(response.status, code, line);
    }
    await response.body?.cancel();
    const etag = strongEtag(response.headers.get("etag"));
    return etag ? { etag } : {};
  }

  async delete(key: string): Promise<void> {
    const response = await this.#request("DELETE", this.url(key));
    await response.body?.cancel();
    if (!response.ok && response.status !== 404) {
      throw new S3Error(response.status, undefined, `DELETE ${key}: HTTP ${response.status}`);
    }
  }

  /** One page of a listing in key order: the keys after `after`, at most `limit` of them. */
  async listPage(prefix: string, options: { after?: string; limit?: number } = {}): Promise<{ contents: ObjectInfo[]; truncated: boolean }> {
    const query: Record<string, string> = { "list-type": "2", prefix };
    if (options.after) query["start-after"] = options.after;
    if (options.limit) query["max-keys"] = String(options.limit);
    const response = await this.#request("GET", this.url("", query));
    if (!response.ok) return this.#fail(response, `LIST ${prefix}`);
    const page = parseListObjectsV2(await response.text());
    return { contents: page.contents, truncated: page.isTruncated };
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = { "list-type": "2", prefix };
      if (token) query["continuation-token"] = token;
      const response = await this.#request("GET", this.url("", query));
      if (!response.ok) return this.#fail(response, `LIST ${prefix}`);
      const page = parseListObjectsV2(await response.text());
      out.push(...page.contents);
      token = page.isTruncated ? page.nextContinuationToken : undefined;
    } while (token);
    return out;
  }
}

/**
 * The object's own ETag. Cloudflare (R2) compresses text responses such as
 * JSON on the way to the browser and then marks the ETag weak (W/"..."); an
 * If-Match with a weak ETag never matches, so every conditional write of a
 * JSON object would fail. The quoted value inside is the object's.
 */

function firstServerTime(xml: string): string | undefined {
  return /<ServerTime>([^<]+)<\/ServerTime>/.exec(xml)?.[1];
}
