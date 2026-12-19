import { describe, expect, it } from "vitest";
import { clockAt, playFrom, playheadAfter } from "./playback";

const sec = { startMs: 5400, endMs: 7800 };

describe("where playback starts", () => {
  it("plays from the playhead inside the section, else from the section's start", () => {
    expect(playFrom(6000, sec)).toBe(6000);
    expect(playFrom(3080, sec)).toBe(5400); // left behind before it
    expect(playFrom(9000, sec)).toBe(5400); // after it
    expect(playFrom(7790, sec)).toBe(5400); // at its very end: again from the start
  });

  it("brings the playhead along when the section is moved, and to its start when it falls out", () => {
    expect(playheadAfter(1000, { startMs: 0, endMs: 2400 }, sec)).toBe(6400);
    expect(playheadAfter(3080, { startMs: 0, endMs: 2400 }, sec)).toBe(5400);
    // Trimmed: stays while still inside, else the new start.
    expect(playheadAfter(6000, sec, { startMs: 5800, endMs: 7800 })).toBe(6000);
    expect(playheadAfter(5500, sec, { startMs: 5800, endMs: 7800 })).toBe(5800);
  });

  it("starts the scheduled clock at the playhead's frame, in any direction", () => {
    const forward = { times: [1000, 1500, 2000, 2500], delays: [500, 500, 500, 500] };
    expect(clockAt(forward, 1000)).toBe(0);
    expect(clockAt(forward, 2000)).toBe(1000);
    const reverse = { times: [2500, 2000, 1500, 1000], delays: [500, 500, 500, 500] };
    expect(clockAt(reverse, 1500)).toBe(1000);
  });
});
