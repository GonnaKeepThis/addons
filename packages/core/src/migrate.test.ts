import { describe, expect, it } from "vitest";
import { CAPTURE_SCHEMA_VERSION } from "./capture";
import { readCapture, readStoredCapture, upgradeRecord } from "./migrate";

const valid = {
  schemaVersion: CAPTURE_SCHEMA_VERSION,
  id: "a".repeat(64),
  contentHash: "a".repeat(64),
  createdAt: "2026-11-27T10:00:00.000Z",
  updatedAt: "2026-11-27T10:00:00.000Z",
  media: { mimeType: "image/png", byteSize: 1, animated: false },
  source: { site: "reddit", permalink: "https://www.reddit.com/r/x/", originalMediaUrl: "https://i.redd.it/x.png" },
  context: {},
  user: {},
  usage: {},
};

describe("upgradeRecord", () => {
  const migrations = {
    1: (r: Record<string, unknown>) => ({ ...r, renamed: r.old, old: undefined }),
    2: (r: Record<string, unknown>) => ({ ...r, added: true }),
  };

  it("runs every step from the stored version to the target, in order", () => {
    const out = upgradeRecord({ schemaVersion: 1, old: "x" }, 3, migrations);
    expect(out).toEqual({ from: 1, record: { schemaVersion: 3, renamed: "x", old: undefined, added: true } });
  });

  it("treats a record without a version as version 1", () => {
    expect(upgradeRecord({ old: "x" }, 2, migrations)).toMatchObject({ from: 1, record: { schemaVersion: 2, renamed: "x" } });
  });

  it("reports records from a newer version and gaps in the chain", () => {
    expect(upgradeRecord({ schemaVersion: 4 }, 3, migrations)).toEqual({ newer: 4 });
    expect(upgradeRecord({ schemaVersion: 1 }, 3, { 1: migrations[1] })).toEqual({ gap: 2 });
  });
});

describe("readCapture", () => {
  it("reads a current record and fills defaults", () => {
    const out = readCapture(valid);
    expect(out.ok && out.capture.user.tags).toEqual([]);
    expect(out.ok && out.migrated).toBe(false);
  });

  it("keeps newer and damaged records apart instead of throwing", () => {
    expect(readCapture({ ...valid, schemaVersion: CAPTURE_SCHEMA_VERSION + 1 })).toMatchObject({ ok: false, reason: "newer", id: valid.id });
    const damaged = readCapture({ ...valid, contentHash: "nope" });
    expect(damaged).toMatchObject({ ok: false, reason: "invalid", id: valid.id });
    expect(!damaged.ok && damaged.reason === "invalid" && damaged.error).toMatch(/^contentHash/);
    expect(readCapture(null)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("upgrades a schema 1 record with the shipped migrations", () => {
    const v1 = { ...valid, schemaVersion: 1, usage: { count: 2 } } as Record<string, unknown>;
    delete v1.sightings;
    const out = readCapture(v1);
    expect(out.ok && out.migrated).toBe(true);
    expect(out.ok && out.capture).toMatchObject({ schemaVersion: CAPTURE_SCHEMA_VERSION, sightings: [], usage: { count: 2, recent: [] } });
  });

  it("schema 12 to 13: tags from before get the record's time as theirs, and only when there are tags", () => {
    const tagged = readCapture({ ...valid, schemaVersion: 12, user: { tags: ["cat"], favourite: false }, clock: { favourite: valid.createdAt } });
    expect(tagged.ok && tagged.capture.clock).toEqual({ favourite: valid.createdAt, tags: valid.updatedAt });
    const bare = readCapture({ ...valid, schemaVersion: 12, user: { tags: [], favourite: false } });
    expect(bare.ok && bare.capture.clock).toBeUndefined();
  });
});

describe("readStoredCapture", () => {
  const written = (() => {
    const outcome = readCapture(valid);
    if (!outcome.ok) throw new Error("fixture");
    return JSON.parse(JSON.stringify(outcome.capture)) as Record<string, unknown>;
  })();

  it("takes a row as it was written, the same as the full read", () => {
    const fast = readStoredCapture(structuredClone(written));
    expect(fast).toEqual(readCapture(structuredClone(written)));
  });

  it("sends older and damaged rows through the full read", () => {
    const damaged: Array<[string, (r: Record<string, any>) => void]> = [
      ["no id", (r) => delete r.id],
      ["bad hash", (r) => (r.contentHash = "zz")],
      ["no created", (r) => delete r.createdAt],
      ["no media", (r) => delete r.media],
      ["media size", (r) => (r.media.byteSize = "1")],
      ["no stored", (r) => delete r.media.stored],
      ["no source site", (r) => delete r.source.site],
      ["replies", (r) => (r.context.replies = "x")],
      ["sightings", (r) => delete r.sightings],
      ["tags", (r) => (r.user.tags = null)],
      ["usage", (r) => delete r.usage.recent],
      ["ai", (r) => (r.ai = { tags: "x" })],
      ["words", (r) => (r.pictureText = { text: 1 })],
    ];
    for (const [name, damage] of damaged) {
      const row = structuredClone(written);
      damage(row);
      expect(readStoredCapture(row), name).toEqual(readCapture(row));
    }
    const older = { ...structuredClone(written), schemaVersion: 1 };
    expect(readStoredCapture(older)).toMatchObject({ ok: true, migrated: true });
    expect(readStoredCapture({ ...written, schemaVersion: CAPTURE_SCHEMA_VERSION + 1 })).toMatchObject({ ok: false, reason: "newer" });
  });
});
