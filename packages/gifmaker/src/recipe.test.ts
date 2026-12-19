import { describe, expect, it } from "vitest";
import { MadeRecipe } from "@gonnakeepthis/core";
import { captionsAt, defaultRecipe, frameSchedule, outputSize, playLengthMs, repeatFor } from "./recipe";

const base = { startMs: 1000, endMs: 4000, fps: 15, speed: 1, direction: "forward" as const };

describe("frameSchedule", () => {
  it("takes one frame per 1000/fps ms and keeps the clip's length on the 10 ms grid", () => {
    const s = frameSchedule(base);
    expect(s.times).toHaveLength(45);
    expect(s.times[0]).toBe(1000);
    expect(s.delays.every((d) => d % 10 === 0 && d >= 60 && d <= 70)).toBe(true);
    expect(playLengthMs(s)).toBe(3000);
  });

  it("covers more source per frame when sped up, and plays shorter", () => {
    const s = frameSchedule({ ...base, speed: 2 });
    expect(s.times).toHaveLength(23);
    expect(s.times[1]! - s.times[0]!).toBe(133);
  });

  it("reverses and boomerangs without showing an end twice", () => {
    const fwd = frameSchedule({ ...base, fps: 2 }).times;
    expect(frameSchedule({ ...base, fps: 2, direction: "reverse" }).times).toEqual([...fwd].reverse());
    const b = frameSchedule({ ...base, fps: 2, direction: "boomerang" });
    expect(b.times).toEqual([1000, 1500, 2000, 2500, 3000, 3500, 3000, 2500, 2000, 1500]);
    expect(b.unique).toEqual(fwd);
  });

  it("never writes delays browsers would slow down", () => {
    expect(frameSchedule({ ...base, fps: 50 }).delays.every((d) => d >= 20)).toBe(true);
  });
});

describe("sizes and defaults", () => {
  it("never upscales and keeps the crop's shape", () => {
    expect(outputSize({ width: 480 }, { width: 1280, height: 720 })).toEqual({ width: 480, height: 270 });
    expect(outputSize({ width: 480 }, { width: 320, height: 240 })).toEqual({ width: 320, height: 240 });
    expect(outputSize({ width: 300, crop: { x: 0.25, y: 0, w: 0.5625, h: 1 } }, { width: 1280, height: 720 })).toEqual({ width: 300, height: 300 });
  });

  it("starts with a few seconds around the paused moment, as a valid recipe", () => {
    const r = defaultRecipe({ width: 1280, height: 720, durationMs: 60_000 }, 30_000);
    expect(r.endMs - r.startMs).toBe(3000);
    expect(r.startMs).toBe(29_000);
    expect(MadeRecipe.parse(r)).toEqual(r);
    const short = defaultRecipe({ width: 200, height: 200, durationMs: 1200 });
    expect(short).toMatchObject({ startMs: 0, endMs: 1200, width: 200 });
  });

  it("maps plays to GIF loop counts", () => {
    expect([0, 1, 2, 3].map(repeatFor)).toEqual([0, -1, 1, 2]);
  });
});

describe("captionsAt", () => {
  it("shows untimed captions throughout and timed ones in their window", () => {
    const whole = { text: "eu când", position: "top" as const, size: 0.1, style: "meme" as const };
    const timed = { ...whole, text: "factura", startMs: 2000, endMs: 3000 };
    expect(captionsAt([whole, timed], 1500)).toEqual([whole]);
    expect(captionsAt([whole, timed], 2000)).toEqual([whole, timed]);
    expect(captionsAt([whole, timed], 3000)).toEqual([whole]);
    expect(captionsAt([{ ...whole, text: "  " }], 0)).toEqual([]);
  });
});
