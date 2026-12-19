import { sha256Hex } from "./sigv4";

/** A tiny S3 server over fetch: checks requests are signed and implements the parts we use. */
export function fakeS3(options: { conditional?: boolean; pageSize?: number; compressText?: boolean; now?: () => Date } = {}) {
  const objects = new Map<string, { body: Uint8Array<ArrayBuffer>; etag: string; type: string; at?: string }>();
  const requests: Array<{ method: string; url: string; headers: Headers }> = [];
  let n = 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const method = init?.method ?? "GET";
    requests.push({ method, url: url.toString(), headers });
    if (!headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256 Credential=")) {
      return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
    }
    const [, bucket, ...rest] = url.pathname.split("/");
    if (bucket !== "bkt") return new Response("<Error><Code>NoSuchBucket</Code><Message>nope</Message></Error>", { status: 404 });
    const key = rest.map(decodeURIComponent).join("/");
    const existing = objects.get(key);
    if (method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const startAfter = url.searchParams.get("start-after");
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && (!startAfter || k > startAfter)).sort();
      const start = Number(url.searchParams.get("continuation-token") ?? 0);
      const size = Math.min(options.pageSize ?? 1000, Number(url.searchParams.get("max-keys") ?? 1000));
      const page = keys.slice(start, start + size);
      const truncated = start + size < keys.length;
      const xml = `<ListBucketResult><IsTruncated>${truncated}</IsTruncated>${
        truncated ? `<NextContinuationToken>${start + size}</NextContinuationToken>` : ""
      }${page
        .map((k) => `<Contents><Key>${k}</Key><Size>${objects.get(k)!.body.length}</Size><ETag>${objects.get(k)!.etag}</ETag><LastModified>${objects.get(k)!.at ?? "2026-11-27T00:00:00.000Z"}</LastModified></Contents>`)
        .join("")}</ListBucketResult>`;
      return new Response(xml, { status: 200 });
    }
    if (method === "GET" || method === "HEAD") {
      if (!existing) return new Response(method === "HEAD" ? null : "<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      // Like Cloudflare when it compresses a text response on the way: the ETag turns weak.
      const weak = options.compressText && /json|text/.test(existing.type);
      return new Response(method === "HEAD" ? null : existing.body, {
        status: 200,
        headers: { etag: weak ? `W/${existing.etag}` : existing.etag, "content-type": existing.type, "content-length": String(existing.body.length) },
      });
    }
    if (method === "PUT") {
      if (options.conditional !== false) {
        const ifMatch = headers.get("if-match");
        const ifNoneMatch = headers.get("if-none-match");
        if (ifNoneMatch === "*" && existing) return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
        if (ifMatch && existing?.etag !== ifMatch) return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
      }
      const body = (init?.body as Uint8Array<ArrayBuffer>).slice();
      if (headers.get("x-amz-content-sha256") !== (await sha256Hex(body))) {
        return new Response("<Error><Code>XAmzContentSHA256Mismatch</Code></Error>", { status: 400 });
      }
      const etag = `"${++n}"`;
      objects.set(key, { body, etag, type: headers.get("content-type") ?? "", at: (options.now?.() ?? new Date("2026-11-27T00:00:00.000Z")).toISOString() });
      return new Response(null, { status: 200, headers: { etag } });
    }
    if (method === "DELETE") {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
  };
  return { objects, requests, fetchFn };
}

