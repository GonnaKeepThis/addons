import { type AiSettings, parseAiSettings } from "@gonnakeepthis/ai";
import type { Capture, EnrichmentResponse } from "@gonnakeepthis/core";
import { describe, expect, it, vi } from "vitest";
import { catchUpBatch } from "./enrich";
import { type CheckDeps, checkOwnModel, fresh, LOOK_AGAIN_MS, offerable, type OwnModel, RETRY_FAILED_MS, reusable, withOwnModel } from "./own-model";

const NOW = new Date("2026-12-10T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const settings = (over: Partial<AiSettings> = {}): AiSettings => ({ ...parseAiSettings(undefined), ...over });
const ready: OwnModel = { state: "ready", browser: "Chrome 142", at: ago(1000) };
const answer = (tags: string[]): EnrichmentResponse => ({ result: { tags, intents: [], description: "" } }) as unknown as EnrichmentResponse;

function deps(over: Partial<CheckDeps> & { stored?: OwnModel } = {}) {
  const saved: OwnModel[] = [];
  const d: CheckDeps = {
    availability: vi.fn(async () => "available" as const),
    enrich: vi.fn(async () => answer(["keep"])),
    picture: async () => ({ mimeType: "image/png", data: "" }) as never,
    browser: "Chrome 142",
    load: async () => over.stored,
    save: async (own) => void saved.push(own),
    now: () => NOW,
    ...over,
  };
  return { d, saved };
}

describe("the browser's own model", () => {
  it("is used only when nothing else was chosen, the person wants it, and it passed its check", () => {
    expect(withOwnModel(settings(), ready).provider).toBe("chrome-builtin");
    expect(withOwnModel(settings({ provider: "gemini" }), ready).provider).toBe("gemini");
    expect(withOwnModel(settings({ ownModel: false }), ready).provider).toBe("off");
    expect(withOwnModel(settings(), { ...ready, state: "failed" }).provider).toBe("off");
    expect(withOwnModel(settings(), undefined).provider).toBe("off");
  });

  it("defaults to wanted, so a person who changes nothing gets it", () => {
    expect(parseAiSettings(undefined).ownModel).toBe(true);
    expect(parseAiSettings({ provider: "off" }).ownModel).toBe(true);
  });

  it("is offered for download only where the device can run it and does not have it", () => {
    const absent = (availability: OwnModel["availability"]): OwnModel => ({ state: "absent", availability, browser: "Chrome 142", at: ago(0) });
    expect(offerable(settings(), absent("downloadable"))).toBe(true);
    // This computer cannot run it: never offered.
    expect(offerable(settings(), absent("unavailable"))).toBe(false);
    expect(offerable(settings(), { state: "unsupported", browser: "Firefox 140", at: ago(0) })).toBe(false);
    // Already fetching, or already here: nothing to ask.
    expect(offerable(settings(), absent("downloading"))).toBe(false);
    expect(offerable(settings(), ready)).toBe(false);
    // Another AI tags, or the person turned tagging off.
    expect(offerable(settings({ provider: "gemini" }), absent("downloadable"))).toBe(false);
    expect(offerable(settings({ ownModel: false }), absent("downloadable"))).toBe(false);
  });

  it("is offered back in one tap after the person turned tagging off", () => {
    expect(reusable(settings({ ownModel: false }), ready)).toBe(true);
    expect(reusable(settings(), ready)).toBe(false);
    expect(reusable(settings({ ownModel: false }), { ...ready, state: "absent" })).toBe(false);
  });

  it("is ready after one picture comes back with tags", async () => {
    const { d, saved } = deps();
    expect((await checkOwnModel(d)).state).toBe("ready");
    expect(saved).toHaveLength(1);
  });

  it("never asks the model anything (which could start a download) unless the browser says it is already here", async () => {
    for (const found of ["downloadable", "downloading", "unavailable"] as const) {
      const { d } = deps({ availability: async () => found });
      expect(await checkOwnModel(d)).toMatchObject({ state: "absent", availability: found });
      expect(d.enrich).not.toHaveBeenCalled();
    }
    const { d } = deps({ availability: async () => "unsupported" });
    expect((await checkOwnModel(d)).state).toBe("unsupported");
  });

  it("fails on an empty answer or an error, and says why", async () => {
    expect((await checkOwnModel(deps({ enrich: async () => answer([]) }).d)).state).toBe("failed");
    const own = await checkOwnModel(deps({ enrich: async () => Promise.reject(new Error("model crashed")) }).d);
    expect(own).toMatchObject({ state: "failed", why: "model crashed" });
  });

  it("checks again only when what is stored no longer answers for this device", async () => {
    expect(fresh(ready, "Chrome 142", NOW)).toBe(true);
    expect(fresh(ready, "Chrome 143", NOW)).toBe(false);
    expect(fresh({ ...ready, state: "absent", at: ago(LOOK_AGAIN_MS - 1) }, "Chrome 142", NOW)).toBe(true);
    expect(fresh({ ...ready, state: "absent", at: ago(LOOK_AGAIN_MS + 1) }, "Chrome 142", NOW)).toBe(false);
    expect(fresh({ ...ready, state: "failed", at: ago(RETRY_FAILED_MS + 1) }, "Chrome 142", NOW)).toBe(false);
    const { d } = deps({ stored: ready });
    expect(await checkOwnModel(d)).toBe(ready);
    expect(d.availability).not.toHaveBeenCalled();
    await checkOwnModel(d, { force: true });
    expect(d.availability).toHaveBeenCalled();
  });
});

describe("catching up on older keeps", () => {
  const own = { id: "chrome-builtin", model: "gemini-nano", promptVersion: "v9" };
  const keep = (id: string, createdAt: string, over: Partial<Capture> = {}): Capture =>
    ({ id, createdAt, user: {}, ...over }) as unknown as Capture;

  it("takes the newest keeps nothing read yet, a few at a time", () => {
    const all = [keep("a", "2026-01-01"), keep("b", "2026-03-01"), keep("c", "2026-02-01")];
    expect(catchUpBatch(all, new Set(), own, 2).map((c) => c.id)).toEqual(["b", "c"]);
  });

  it("leaves alone keeps marked not for AI, keeps already queued, and tags another AI made", () => {
    const all = [
      keep("marked", "2026-01-01", { user: { notForAi: true } } as never),
      keep("queued", "2026-01-02"),
      keep("gemini", "2026-01-03", { ai: { provider: "gemini", model: "x", promptVersion: "v1" } } as never),
      keep("old-own", "2026-01-04", { ai: { provider: "chrome-builtin", model: "gemini-nano", promptVersion: "v1" } } as never),
      keep("done", "2026-01-05", { ai: { provider: "chrome-builtin", model: "gemini-nano", promptVersion: "v9" } } as never),
    ];
    expect(catchUpBatch(all, new Set(["queued"]), own).map((c) => c.id)).toEqual(["old-own"]);
  });
});
