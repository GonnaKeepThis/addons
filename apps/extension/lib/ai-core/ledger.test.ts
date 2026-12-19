import { describe, expect, it } from "vitest";
import { memoryPlatform } from "../platform/memory";
import { LEDGER_KEY, note, parseLedger, readLedger, tally } from "./ledger";

describe("the ledger of AI jobs on this device", () => {
  it("counts by month, job and engine; a failed call costs nothing", () => {
    const dec = new Date("2026-12-09T10:00:00Z");
    let l = tally({}, { job: "translate", engine: "gemini", ok: true, ms: 420.4, usd: 0.001 }, dec);
    l = tally(l, { job: "translate", engine: "gemini", ok: false, ms: 80, usd: 0.001 }, dec);
    l = tally(l, { job: "translate", engine: "browser", ok: true, ms: 30 }, dec);
    expect(l).toEqual({ "2026-12": { translate: { gemini: { n: 2, failed: 1, ms: 500, usd: 0.001 }, browser: { n: 1, failed: 0, ms: 30, usd: 0 } } } });
  });

  it("keeps this month and the one before", () => {
    const one = { n: 1, failed: 0, ms: 1, usd: 0 };
    const old = { "2026-10": { translate: { browser: one } }, "2026-12": { translate: { browser: one } } };
    const l = tally(old, { job: "translate", engine: "browser", ok: true, ms: 1 }, new Date("2027-01-02T00:00:00Z"));
    expect(Object.keys(l)).toEqual(["2026-12", "2027-01"]);
  });

  it("reads anything stored without throwing", () => {
    expect(parseLedger(undefined)).toEqual({});
    expect(parseLedger({ nonsense: 1, "2026-12": { translate: { gemini: { n: "x", usd: -1 } } } })).toEqual({ "2026-12": { translate: { gemini: { n: 0, failed: 0, ms: 0, usd: 0 } } } });
  });

  it("two calls ending together both count", async () => {
    const p = memoryPlatform();
    const now = () => new Date("2026-12-09T10:00:00Z");
    await Promise.all([note(p, { job: "translate", engine: "browser", ok: true, ms: 5 }, now), note(p, { job: "translate", engine: "browser", ok: true, ms: 7 }, now)]);
    expect((await readLedger(p))["2026-12"]?.translate?.browser).toEqual({ n: 2, failed: 0, ms: 12, usd: 0 });
    expect(Object.keys(await p.storage.get([LEDGER_KEY]))).toEqual([LEDGER_KEY]);
  });
});
