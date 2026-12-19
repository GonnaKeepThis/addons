import { Sha256 } from "@aws-crypto/sha256-js";
import { PreconditionFailedError, strongEtag } from "@gonnakeepthis/core";
import { SignatureV4 } from "@smithy/signature-v4";
import { describe, expect, it } from "vitest";
import { probeStore } from "./probe";
import { fakeS3 } from "./testing";
import { S3Error, S3ObjectStore, S3UploadRefusedError } from "./s3";
import { EMPTY_SHA256, sha256Hex, signRequest, uriEncode } from "./sigv4";
import { parseListObjectsV2 } from "./xml";

const credentials = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

const signatureOf = (authorization: string) => /Signature=([0-9a-f]+)/.exec(authorization)?.[1];

describe("SigV4", () => {
  it("matches the worked GET Object example in the S3 documentation", async () => {
    const headers = await signRequest({
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      headers: { Range: "bytes=0-9" },
      payloadHash: EMPTY_SHA256,
      region: "us-east-1",
      credentials,
      now: new Date("2013-05-24T00:00:00Z"),
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  // The AWS SDK's own signer as the reference, over the request shapes we send.
  const cases: Array<{ name: string; method: string; url: string; headers?: Record<string, string>; body?: string }> = [
    { name: "path-style GET with port", method: "GET", url: "http://127.0.0.1:9000/my-bucket/gonnakeepthis/manifest.json" },
    {
      name: "list with query",
      method: "GET",
      url: "https://acc.r2.cloudflarestorage.com/b/?list-type=2&prefix=gonnakeepthis%2Ffiles%2F&continuation-token=a%2Bb%3D%3D",
    },
    {
      name: "conditional PUT with body",
      method: "PUT",
      url: "https://bucket.s3.eu-central-1.amazonaws.com/gonnakeepthis/manifest.json",
      headers: { "content-type": "application/json", "if-match": '"abc123"' },
      body: '{"hello":"world"}',
    },
    { name: "key needing encoding", method: "DELETE", url: `https://s3.example.com/b/${uriEncode("odd key (1)+ü.png")}` },
  ];

  for (const c of cases) {
    it(`agrees with @smithy/signature-v4: ${c.name}`, async () => {
      const now = new Date("2026-11-27T12:34:56Z");
      const url = new URL(c.url);
      const payloadHash = c.body ? await sha256Hex(c.body) : EMPTY_SHA256;
      const ours = await signRequest({
        method: c.method,
        url,
        headers: c.headers ?? {},
        payloadHash,
        region: "eu-central-1",
        credentials,
        now,
      });

      const reference = new SignatureV4({ credentials, region: "eu-central-1", service: "s3", sha256: Sha256, uriEscapePath: false, applyChecksum: true });
      const query: Record<string, string> = {};
      for (const [k, v] of url.searchParams) query[k] = v;
      const signed = await reference.sign(
        {
          method: c.method,
          protocol: url.protocol,
          hostname: url.hostname,
          ...(url.port ? { port: Number(url.port) } : {}),
          path: url.pathname,
          query,
          headers: { host: url.host, "x-amz-content-sha256": payloadHash, ...(c.headers ?? {}) },
          ...(c.body ? { body: c.body } : {}),
        },
        { signingDate: now },
      );
      expect(signatureOf(ours.authorization!)).toBe(signatureOf(String(signed.headers.authorization)));
    });
  }

  it("signs the session token when there is one", async () => {
    const headers = await signRequest({
      method: "GET",
      url: new URL("https://b.s3.amazonaws.com/k"),
      region: "us-east-1",
      credentials: { ...credentials, sessionToken: "tok" },
    });
    expect(headers["x-amz-security-token"]).toBe("tok");
    expect(headers.authorization).toContain("x-amz-security-token");
  });
});

describe("S3 XML", () => {
  it("parses a ListObjectsV2 page", () => {
    const page = parseListObjectsV2(`<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
        <Name>b</Name><Prefix>gonnakeepthis/files/</Prefix><KeyCount>2</KeyCount><IsTruncated>true</IsTruncated>
        <NextContinuationToken>tok&amp;en</NextContinuationToken>
        <Contents><Key>gonnakeepthis/files/aa</Key><LastModified>2026-11-01T10:00:00.000Z</LastModified><ETag>&quot;e1&quot;</ETag><Size>12</Size></Contents>
        <Contents><Key>a &lt;b&gt;</Key><LastModified>2026-11-02T10:00:00.000Z</LastModified><ETag>"e2"</ETag><Size>3</Size></Contents>
      </ListBucketResult>`);
    expect(page).toEqual({
      isTruncated: true,
      nextContinuationToken: "tok&en",
      contents: [
        { key: "gonnakeepthis/files/aa", size: 12, etag: '"e1"', lastModified: "2026-11-01T10:00:00.000Z" },
        { key: "a <b>", size: 3, etag: '"e2"', lastModified: "2026-11-02T10:00:00.000Z" },
      ],
    });
  });
});

const config = {
  endpoint: "http://127.0.0.1:9000/",
  region: "us-east-1",
  bucket: "bkt",
  pathStyle: true,
  credentials,
};

describe("S3ObjectStore", () => {
  it("builds path-style and virtual-hosted URLs", () => {
    expect(new S3ObjectStore(config).url("gonnakeepthis/a b.json").toString()).toBe("http://127.0.0.1:9000/bkt/gonnakeepthis/a%20b.json");
    const aws = new S3ObjectStore({ ...config, endpoint: "https://s3.eu-central-1.amazonaws.com", pathStyle: false });
    expect(aws.url("k", { "list-type": "2" }).toString()).toBe("https://bkt.s3.eu-central-1.amazonaws.com/k?list-type=2");
  });

  it("round-trips objects, ETags and conditional writes", async () => {
    const s3 = fakeS3();
    const store = new S3ObjectStore(config, { fetch: s3.fetchFn });
    const { etag } = await store.put("k/one.json", '{"a":1}', { contentType: "application/json", ifNoneMatch: "*" });
    expect(etag).toBe('"1"');
    await expect(store.put("k/one.json", "x", { ifNoneMatch: "*" })).rejects.toBeInstanceOf(PreconditionFailedError);
    await expect(store.put("k/one.json", "x", { ifMatch: '"nope"' })).rejects.toBeInstanceOf(PreconditionFailedError);
    await store.put("k/one.json", '{"a":2}', { ifMatch: '"1"' });

    const got = await store.get("k/one.json");
    expect(await got?.body.text()).toBe('{"a":2}');
    expect(got?.etag).toBe('"2"');
    expect(await store.head("k/one.json")).toMatchObject({ key: "k/one.json", size: 7, etag: '"2"' });
    expect(await store.get("k/missing")).toBeUndefined();
    expect(await store.head("k/missing")).toBeUndefined();
    await store.delete("k/one.json");
    expect(await store.get("k/one.json")).toBeUndefined();
    expect(s3.requests.every((r) => r.headers.get("x-amz-date"))).toBe(true);
  });

  it("follows list continuation tokens", async () => {
    const s3 = fakeS3({ pageSize: 2 });
    const store = new S3ObjectStore(config, { fetch: s3.fetchFn });
    for (const k of ["p/a", "p/b", "p/c", "p/d", "p/e", "q/z"]) await store.put(k, k);
    expect((await store.list("p/")).map((o) => o.key)).toEqual(["p/a", "p/b", "p/c", "p/d", "p/e"]);
  });

  it("puts the S3 error code in the message", async () => {
    const store = new S3ObjectStore({ ...config, bucket: "other" }, { fetch: fakeS3().fetchFn });
    await expect(store.put("k", "v")).rejects.toThrow("HTTP 404 NoSuchBucket (nope)");
  });

  it("a weak ETag on a compressed read still works for If-Match (Cloudflare compresses JSON)", async () => {
    const s3 = fakeS3({ compressText: true });
    const store = new S3ObjectStore(config, { fetch: s3.fetchFn });
    await store.put("k/r.json", '{"a":1}', { contentType: "application/json", ifNoneMatch: "*" });
    const got = await store.get("k/r.json");
    expect(got?.etag).toBe('"1"');
    expect((await store.head("k/r.json"))?.etag).toBe('"1"');
    await expect(store.put("k/r.json", '{"a":2}', { contentType: "application/json", ifMatch: got!.etag! })).resolves.toBeTruthy();
    expect(strongEtag('W/"x"')).toBe('"x"');
    expect(strongEtag(null)).toBeUndefined();
  });

  it("probe replaces what it just read, so a service that refuses that is caught", async () => {
    const ok = await probeStore(new S3ObjectStore(config, { fetch: fakeS3({ compressText: true }).fetchFn }), "gonnakeepthis/");
    expect(ok).toMatchObject({ ok: true, conditionalWrites: true });
    // A service that hands back an ETag If-Match never accepts.
    const s3 = fakeS3();
    const broken: typeof fetch = async (input, init) => {
      const res = await s3.fetchFn(input, init);
      const etag = res.headers.get("etag");
      if (!etag || (init?.method ?? "GET") === "PUT") return res;
      const headers = new Headers(res.headers);
      headers.set("etag", '"mangled"');
      return new Response(res.body, { status: res.status, headers });
    };
    const refused = await probeStore(new S3ObjectStore(config, { fetch: broken }), "gonnakeepthis/");
    expect(refused).toMatchObject({ ok: true, conditionalWrites: false });
    expect([...s3.objects.keys()]).toEqual([]);
  });

  it("probe catches a service that takes a write over a file that changed since it was read", async () => {
    const s3 = fakeS3();
    // Honours If-None-Match but ignores If-Match.
    const lax: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.delete("if-match");
      return s3.fetchFn(input, { ...init, headers });
    };
    const result = await probeStore(new S3ObjectStore(config, { fetch: lax }), "gonnakeepthis/");
    expect(result).toMatchObject({ ok: true, conditionalWrites: false });
    expect(result.steps.join(" ")).toContain("a write over a changed file was accepted");
  });

  it("a PUT the bucket refuses for being full or read-only is an upload refusal, not a fault", async () => {
    const answer = (status: number, xml: string): typeof fetch => async (_input, init) =>
      (init?.method ?? "GET") === "PUT" ? new Response(xml, { status, headers: { "content-type": "application/xml" } }) : new Response(null, { status: 404 });
    const full = new S3ObjectStore(config, { fetch: answer(403, "<Error><Code>AccessDenied</Code><Message>Cannot upload files, storage cap exceeded.</Message></Error>") });
    await expect(full.put("k", "v")).rejects.toMatchObject({ name: "S3UploadRefusedError", reason: "full" });
    const quota = new S3ObjectStore(config, { fetch: answer(507, "") });
    await expect(quota.put("k", "v")).rejects.toMatchObject({ reason: "full" });
    const readOnly = new S3ObjectStore(config, { fetch: answer(403, "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>") });
    const error = await readOnly.put("k", "v").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(S3UploadRefusedError);
    expect(error).toMatchObject({ reason: "read-only", status: 403, code: "AccessDenied" });
    // A wrong secret is a fault to show, not a refusal to work around.
    const wrong = new S3ObjectStore(config, { fetch: answer(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>") });
    const fault = await wrong.put("k", "v").catch((e: unknown) => e);
    expect(fault).toBeInstanceOf(S3Error);
    expect(fault).not.toBeInstanceOf(S3UploadRefusedError);
  });

  it("signs by the bucket's clock once a refusal shows this device's clock is off", async () => {
    const real = Date.parse("2026-12-18T10:00:00Z");
    const s3 = fakeS3();
    const strict: typeof fetch = async (input, init) => {
      const stamp = new Headers(init?.headers).get("x-amz-date") ?? "";
      const at = Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
      if (Math.abs(at - real) > 15 * 60_000) {
        return new Response("<Error><Code>RequestTimeTooSkewed</Code></Error>", {
          status: 403,
          headers: { date: new Date(real).toUTCString(), "content-type": "application/xml" },
        });
      }
      return s3.fetchFn(input, init);
    };
    // This device thinks it is an hour later.
    const store = new S3ObjectStore(config, { fetch: strict, now: () => new Date(real + 3_600_000) });
    await store.put("k/a", "v");
    expect(await (await store.get("k/a"))?.body.text()).toBe("v");
    expect(await store.head("k/a")).toMatchObject({ key: "k/a" });
    // One refused request to learn the offset, then every request signs right.
    expect(s3.requests.length).toBe(3);
  });

  it("probe reports whether conditional writes work", async () => {
    const good = await probeStore(new S3ObjectStore(config, { fetch: fakeS3().fetchFn }), "gonnakeepthis/");
    expect(good).toMatchObject({ ok: true, conditionalWrites: true });
    const weak = await probeStore(new S3ObjectStore(config, { fetch: fakeS3({ conditional: false }).fetchFn }), "gonnakeepthis/");
    expect(weak).toMatchObject({ ok: true, conditionalWrites: false });
    const bad = await probeStore(new S3ObjectStore({ ...config, bucket: "x" }, { fetch: fakeS3().fetchFn }), "gonnakeepthis/");
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("Check the bucket name");
  });
});

