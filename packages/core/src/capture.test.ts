import { describe, expect, it } from "vitest";
import { CAPTURE_SCHEMA_VERSION, Capture } from "./capture";
import { sha256Hex } from "./hash";

const now = "2026-11-27T10:00:00.000Z";

const minimal = {
  schemaVersion: CAPTURE_SCHEMA_VERSION,
  id: "c1",
  contentHash: "a".repeat(64),
  createdAt: now,
  updatedAt: now,
  media: { mimeType: "image/png", byteSize: 1024, animated: false },
  source: {
    site: "reddit",
    permalink: "https://www.reddit.com/r/test/comments/abc/title/def/",
    originalMediaUrl: "https://i.redd.it/example.png",
  },
  context: {},
  user: {},
  usage: {},
};

describe("Capture", () => {
  it("fills defaults for a minimal record", () => {
    const capture = Capture.parse(minimal);
    expect(capture.user.tags).toEqual([]);
    expect(capture.user.favourite).toBe(false);
    expect(capture.context.replies).toEqual([]);
    expect(capture.usage.count).toBe(0);
    expect(capture.source.nsfw).toBe(false);
    expect(capture.ai).toBeUndefined();
  });

  it("rejects a malformed content hash", () => {
    expect(Capture.safeParse({ ...minimal, contentHash: "nope" }).success).toBe(false);
  });

  it("rejects an unknown schema version", () => {
    expect(Capture.safeParse({ ...minimal, schemaVersion: 99 }).success).toBe(false);
  });
});

describe("sha256Hex", () => {
  it("hashes bytes to lowercase hex", async () => {
    const bytes = new TextEncoder().encode("abc");
    expect(await sha256Hex(bytes.buffer as ArrayBuffer)).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
