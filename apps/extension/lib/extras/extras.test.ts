// @vitest-environment happy-dom
import { extras } from "#gk-extras";
import { MemoryObjectStore } from "@gonnakeepthis/sync";
import { S3ObjectStore } from "@gonnakeepthis/storage-s3";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { renderSlot } from "../../ui/Slot";
import { setPlatform } from "../platform";
import { memoryPlatform } from "../platform/memory";
import { explain, isUnreachable, passesByItself, refOf } from "../problem";
import {
  buildPlainStore,
  changeSettings,
  knownPresets,
  loadSettings,
  missingFields,
  originPattern,
  RemoteSettings,
  saveSettings,
  SETTINGS_KEY,
  STATUS_KEY,
  UnknownPresetError,
} from "../remote-settings";
import { SETTINGS_SYNC_KEY } from "../settings-sync";
import { stopBucketSync } from "../sync-exits";
import { providerName } from "../sync-line";
import type { Slots } from "./types";

const bucket = { enabled: true, preset: "r2", endpoint: "https://acc.r2.example", bucket: "b", accessKeyId: "id", secretAccessKey: "s" };
const elsewhere = { enabled: true, preset: "elsewhere", masterKey: "k", elsewhere: { token: "t" }, autoSyncMinutes: 5 };

// Each test starts with no extras and leaves the build's own as they were (a run with GONNAKEEPTHIS_EXTRAS shares them).
const own = { ...extras };
const clear = () => {
  for (const key of Object.keys(extras)) delete (extras as Record<string, unknown>)[key];
};
beforeEach(clear);
afterEach(() => {
  clear();
  Object.assign(extras, own);
});

describe.skipIf(!!process.env.GONNAKEEPTHIS_EXTRAS)("the public edition", () => {
  it("adds nothing", () => {
    expect(own).toEqual({});
  });
});

describe("sync presets", () => {
  it("dispatch the built-in buckets as before", () => {
    const s = RemoteSettings.parse(bucket);
    expect(missingFields(s)).toEqual([]);
    expect(missingFields(RemoteSettings.parse({ preset: "aws" }))).toEqual(["endpoint", "bucket", "access key ID", "secret access key"]);
    expect(originPattern(s)).toBe("https://acc.r2.example/*");
    expect(originPattern({ ...s, pathStyle: false })).toBe("https://*.acc.r2.example/*");
    expect(buildPlainStore(s)).toBeInstanceOf(S3ObjectStore);
    expect(providerName(s)).toBe("R2");
    expect(providerName({ ...s, preset: "custom" })).toBe("your own storage");
  });

  it("take a target the extras add, and read its fields", () => {
    const store = new MemoryObjectStore();
    extras.sync = {
      presets: [{ id: "elsewhere", store: () => store, origin: () => "https://elsewhere.example/*", missing: () => ["sign-in"], providerName: () => "Elsewhere" }],
      fields: { elsewhere: z.looseObject({ token: z.string().catch(""), spaceId: z.string().catch("").default("") }).catch({ token: "", spaceId: "" }) },
    };
    expect(knownPresets()).toContain("elsewhere");
    const s = RemoteSettings.parse(elsewhere);
    expect(s.enabled).toBe(true);
    expect(s.preset).toBe("elsewhere");
    expect((s as Record<string, unknown>).elsewhere).toEqual({ token: "t", spaceId: "" });
    expect(buildPlainStore(s)).toBe(store);
    expect(originPattern(s)).toBe("https://elsewhere.example/*");
    expect(missingFields(s)).toEqual(["sign-in"]);
    expect(providerName(s)).toBe("Elsewhere");
  });
});

describe("a stored record for a target this build doesn't know", () => {
  const p = memoryPlatform();
  beforeEach(() => {
    setPlatform(p);
    p.data.set(SETTINGS_KEY, elsewhere);
  });
  afterEach(() => {
    p.data.clear();
    setPlatform(undefined);
  });

  it("reads with sync off, every other field kept", async () => {
    const s = await loadSettings();
    expect(s.enabled).toBe(false);
    expect(s.masterKey).toBe("k");
    expect(s.autoSyncMinutes).toBe(5);
    expect((s as Record<string, unknown>).elsewhere).toEqual({ token: "t" });
  });

  it("is never written back by changeSettings, which says so", async () => {
    await expect(changeSettings((current) => ({ ...current, settingsSync: false }))).rejects.toBeInstanceOf(UnknownPresetError);
    expect(p.data.get(SETTINGS_KEY)).toEqual(elsewhere);
  });

  it("keeps its keys, the status, settings sync's copies and this device's keys when sync is stopped over it", async () => {
    p.data.set(STATUS_KEY, { state: "ok", at: "2026-12-01T00:00:00.000Z", message: "Synced" });
    p.data.set(SETTINGS_SYNC_KEY, { kept: true });
    await expect(stopBucketSync(true)).rejects.toBeInstanceOf(UnknownPresetError);
    expect(p.data.get(SETTINGS_KEY)).toEqual(elsewhere);
    expect(p.data.get(STATUS_KEY)).toBeDefined();
    expect(p.data.get(SETTINGS_SYNC_KEY)).toEqual({ kept: true });
  });

  it("is never written over by saveSettings", async () => {
    await expect(saveSettings(RemoteSettings.parse(bucket))).rejects.toBeInstanceOf(UnknownPresetError);
    expect(p.data.get(SETTINGS_KEY)).toEqual(elsewhere);
    expect(explain(new UnknownPresetError("elsewhere")).message).toMatch(/left as they are/);
  });

  it("is written once a build knows its target", async () => {
    extras.sync = { presets: [{ id: "elsewhere", store: () => new MemoryObjectStore(), origin: () => "", missing: () => [], providerName: () => "" }] };
    await changeSettings((current) => ({ ...current, autoSyncMinutes: 30 }));
    expect(p.data.get(SETTINGS_KEY)).toMatchObject({ preset: "elsewhere", autoSyncMinutes: 30, enabled: true });
  });
});

describe("the error chain", () => {
  class FarError extends Error {}
  const offline = new TypeError("Failed to fetch");

  it("is unchanged without extras", () => {
    expect(isUnreachable(offline)).toBe(true);
    expect(passesByItself(new FarError("x"))).toBe(false);
    expect(refOf(new FarError("x"))).toBeUndefined();
    expect(explain(new FarError("x")).message).toMatch(/Something went wrong/);
  });

  it("asks the extras first, and falls through on undefined", () => {
    extras.errors = {
      explain: (e) => (e instanceof FarError ? { message: "Far away." } : undefined),
      passesByItself: (e) => (e instanceof FarError ? true : undefined),
      isUnreachable: (e) => (e instanceof FarError ? false : undefined),
      refOf: (e) => (e instanceof FarError ? "ref-1" : undefined),
    };
    expect(explain(new FarError("x"))).toEqual({ message: "Far away." });
    expect(passesByItself(new FarError("x"))).toBe(true);
    expect(isUnreachable(new FarError("x"))).toBe(false);
    expect(refOf(new FarError("x"))).toBe("ref-1");
    expect(isUnreachable(offline)).toBe(true);
    expect(explain(offline).message).toMatch(/Couldn't reach the bucket/);
  });
});

describe("a slot", () => {
  it("renders nothing when the build fills nothing", () => {
    expect(renderSlot(undefined, "x" as never, {} as never)).toBeNull();
  });

  it("renders what the build puts there, with its props", () => {
    const slots = { x: ({ who }: { who: string }) => createElement("b", null, who) } as unknown as Slots;
    expect(renderToStaticMarkup(createElement("div", null, renderSlot(slots, "x" as never, { who: "here" } as never)))).toBe("<div><b>here</b></div>");
  });
});
