import { describe, expect, it } from "vitest";
import { cropAt, cropMoves, cropRect, defaultRecipe, fitCropKey, fitRecipe, setCropKey } from "./recipe";
import { followFrames, type Gray, matchTemplate, smoothTrack, trackToKeys } from "./track";

const SRC = { width: 640, height: 360, durationMs: 10_000 };

describe("a crop that moves", () => {
  const square = { x: 0, y: 0, w: 360 / 640, h: 1 };
  const base = { ...defaultRecipe(SRC), crop: square };

  it("holds before the first point, glides eased between, holds after the last", () => {
    let r = setCropKey(base, 1000, { x: 0, y: 0, w: square.w, h: 1 }, SRC);
    expect(cropMoves(r)).toBe(false);
    r = setCropKey(r, 3000, { x: 1 - square.w, y: 0, w: square.w, h: 1 }, SRC);
    expect(cropMoves(r)).toBe(true);
    expect(cropAt(r, 0).x).toBe(0);
    expect(cropAt(r, 9000).x).toBeCloseTo(1 - square.w);
    // Halfway in time is halfway in place; a quarter in is less than a quarter (eased).
    expect(cropAt(r, 2000).x).toBeCloseTo((1 - square.w) / 2);
    expect(cropAt(r, 1500).x).toBeLessThan((1 - square.w) / 4);
    // Fractions, not whole pixels, while moving.
    expect(cropRect(r, SRC, 1500).x % 1).not.toBe(0);
    // Setting near an existing point moves that point instead of adding one.
    r = setCropKey(r, 3020, { x: 0.1, y: 0, w: square.w, h: 1 }, SRC);
    expect(r.cropKeys).toHaveLength(2);
  });

  it("cuts jump at the point", () => {
    const r = { ...base, cropKeys: [ { atMs: 0, x: 0, y: 0, w: square.w, h: 1 }, { atMs: 1000, x: 0.4, y: 0, w: square.w, h: 1, ease: "cut" as const } ] };
    expect(cropAt(r, 999).x).toBe(0);
    expect(cropAt(r, 1000).x).toBe(0.4);
  });

  it("keeps every point in the crop's proportions and inside the picture", () => {
    const k = fitCropKey({ x: 0.9, y: 0.5, w: 0.3, h: 0.9 }, square, SRC);
    expect((k.w * SRC.width) / (k.h * SRC.height)).toBeCloseTo(1);
    expect(k.x + k.w).toBeLessThanOrEqual(1);
    expect(k.y + k.h).toBeLessThanOrEqual(1);
    const fitted = fitRecipe({ ...base, cropKeys: [{ atMs: 5, x: 0, y: 0, w: 0.9, h: 0.2 }] }, SRC);
    expect((fitted.cropKeys![0]!.w * 640) / (fitted.cropKeys![0]!.h * 360)).toBeCloseTo(1);
  });
});

/** A dark picture with a textured bright square whose top left is at (x, y). */
function picture(x: number, y: number, w = 120, h = 80): Gray {
  const data = new Float32Array(w * h).fill(20);
  for (let j = 0; j < 14; j++) for (let i = 0; i < 14; i++) data[(y + j) * w + x + i] = 120 + (((i * 73856093) ^ (j * 19349663)) >>> 0) % 120;
  return { data, width: w, height: h };
}

describe("follow this", () => {
  it("finds a template where it moved", () => {
    const a = picture(30, 20);
    const tpl = { data: new Float32Array(14 * 14).map((_, k) => a.data[(20 + Math.floor(k / 14)) * 120 + 30 + (k % 14)]!), width: 14, height: 14 };
    const m = matchTemplate(picture(37, 25), tpl, 30, 20, 10);
    expect([m.x, m.y]).toEqual([37, 25]);
    expect(m.score).toBeGreaterThan(0.95);
  });

  it("follows a moving thing over time, and stops when it is gone", async () => {
    const at = (ms: number) => ({ x: 10 + Math.round(ms / 25), y: 30 + Math.round(ms / 100) });
    const read = async (ms: number) => (ms > 2000 ? { data: new Float32Array(120 * 80).fill(20), width: 120, height: 80 } : picture(at(ms).x, at(ms).y));
    const start = at(0);
    const { points, lostAt } = await followFrames(read, { x: start.x / 120, y: start.y / 80, w: 14 / 120, h: 14 / 80 }, 0, 3000, { width: 120, height: 80 });
    expect(lostAt).toBe(2100);
    const last = points.at(-1)!;
    expect(last.ms).toBe(2000);
    expect(last.cx * 120).toBeCloseTo(at(2000).x + 7, 0);
    const keys = trackToKeys(smoothTrack(points), { w: 0.5, h: 0.5 });
    expect(keys.every((k) => k.tracked && k.x >= 0 && k.x <= 0.5)).toBe(true);
    expect(keys[keys.length - 1]!.x).toBeGreaterThan(keys[0]!.x);
  });
});
