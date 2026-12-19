import { describe, expect, it } from "vitest";
import { type AlarmInfo, keepAlarm } from "./alarms";

/** Alarms as Chrome keeps them: create replaces, and restarts the timer. */
function fakeAlarms(clock: { now: number }) {
  const set = new Map<string, AlarmInfo & { at: number }>();
  return {
    set,
    get: async (name: string) => set.get(name),
    create: (name: string, info: AlarmInfo) => void set.set(name, { ...info, at: clock.now + (info.delayInMinutes ?? info.periodInMinutes) * 60_000 }),
  };
}

describe("keepAlarm", () => {
  it("a worker starting again leaves a running alarm's timer alone", async () => {
    const clock = { now: 0 };
    const alarms = fakeAlarms(clock);
    expect(await keepAlarm(alarms, "snapshot", { periodInMinutes: 360, delayInMinutes: 1 })).toBe(true);
    const at = alarms.set.get("snapshot")!.at;
    // Woken 40 s later by something else, and again: the alarm still fires when it was due.
    for (const t of [40_000, 50_000]) {
      clock.now = t;
      expect(await keepAlarm(alarms, "snapshot", { periodInMinutes: 360, delayInMinutes: 1 })).toBe(false);
    }
    expect(alarms.set.get("snapshot")!.at).toBe(at);
  });

  it("a changed period replaces it", async () => {
    const alarms = fakeAlarms({ now: 0 });
    await keepAlarm(alarms, "x", { periodInMinutes: 60 });
    expect(await keepAlarm(alarms, "x", { periodInMinutes: 30 })).toBe(true);
    expect(alarms.set.get("x")!.periodInMinutes).toBe(30);
  });
});
