import { describe, expect, it } from "vitest";
import { PreconditionFailedError } from "@gonnakeepthis/core";
import { S3Error } from "@gonnakeepthis/storage-s3";
import { explain, isUnreachable, passesByItself } from "./problem";
import { needsLook, RemoteSettings, RETRY_QUIET, retryDelay, statusTone, type SyncStatus } from "./remote-settings";
import { syncLineView } from "./sync-line";

const r2 = RemoteSettings.parse({ enabled: true, preset: "r2", endpoint: "https://acc.r2.cloudflarestorage.com", bucket: "b", accessKeyId: "a", secretAccessKey: "s" });
const failed = (tries?: number): SyncStatus => ({ state: "error", at: new Date().toISOString(), message: "Couldn't reach R2 just now. Trying again in 1 min.", ...(tries ? { tries } : {}) });

describe("failures that pass by themselves", () => {
  it("knows a dropped connection in every browser's words", () => {
    expect(isUnreachable(new TypeError("Failed to fetch"))).toBe(true);
    expect(isUnreachable(new TypeError("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isUnreachable(new TypeError("Load failed"))).toBe(true);
    expect(isUnreachable(new TypeError("x is not a function"))).toBe(false);
  });

  it("retries busy or briefly broken servers, never wrong keys or bugs", () => {
    expect(passesByItself(new PreconditionFailedError("k"))).toBe(true);
    expect(passesByItself(new S3Error(503, "SlowDown", "busy"))).toBe(true);
    expect(passesByItself(new S3Error(429, "TooManyRequests", "slow down"))).toBe(true);
    expect(passesByItself(new S3Error(403, "SignatureDoesNotMatch", "no"))).toBe(false);
    expect(passesByItself(new Error("boom"))).toBe(false);
  });

  it("still explains a lasting connection problem", () => {
    expect(explain(new TypeError("Failed to fetch")).message).toMatch(/Couldn't reach/);
  });

  it("backs off and settles at a quarter hour", () => {
    expect([1, 2, 3, 4, 5, 9].map(retryDelay)).toEqual([1, 2, 5, 10, 15, 15]);
  });
});

describe("the sync line after a blip", () => {
  it("stays calm while sync is still trying again", () => {
    expect(needsLook(failed(1))).toBe(false);
    expect(statusTone(failed(1))).toBe("info");
    const v = syncLineView(r2, failed(1));
    expect(v.dot).not.toBe("warn");
    expect(v.what).toBe("trying again soon");
  });

  it("asks for a look once it lasts, and for any other failure at once", () => {
    expect(needsLook(failed(RETRY_QUIET))).toBe(true);
    expect(syncLineView(r2, failed(RETRY_QUIET)).what).toBe("needs a look");
    expect(needsLook(failed())).toBe(true);
    expect(statusTone(failed())).toBe("error");
  });
});
