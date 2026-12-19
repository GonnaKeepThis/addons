import { defaultRecipe } from "@gonnakeepthis/gifmaker";
import { describe, expect, it } from "vitest";
import { boxAt, dragCrop, followSpan, keyNear, mergeTrack, moveKey, removeKey, setEase, trackedRuns } from "./crop-motion";

const SRC = { width: 640, height: 360, durationMs: 10_000 };
const sq = { x: 0, y: 0, w: 360 / 640, h: 1 };
const base = { ...defaultRecipe(SRC), startMs: 0, endMs: 4000 };

describe("moving crop editing", () => {
  it("starts moving when the box is dragged at another moment", () => {
    let r = dragCrop(base, 500, sq, SRC, undefined);
    expect(r.crop).toEqual(sq);
    expect(r.cropKeys).toBeUndefined();
    // Same moment: still one crop.
    r = dragCrop(r, 520, { ...sq, x: 0.1 }, SRC, 500);
    expect(r.cropKeys).toBeUndefined();
    r = dragCrop(r, 2000, { ...sq, x: 0.4 }, SRC, 500);
    expect(r.cropKeys?.map((k) => k.atMs)).toEqual([500, 2000]);
    expect(boxAt(r, 2000).x).toBeCloseTo(0.4);
    expect(keyNear(r, 2030)).toBe(1);
    r = setEase(r, 1, "cut");
    expect(r.cropKeys![1]!.ease).toBe("cut");
    r = moveKey(r, 1, 100);
    expect(r.cropKeys![1]!.atMs).toBe(520);
    // Down to one point: a still crop where it was.
    r = removeKey(r, 0);
    expect(r.cropKeys).toBeUndefined();
    expect(r.crop!.x).toBeCloseTo(0.4);
  });

  it("puts a track between the points set by hand", () => {
    const r = { ...base, crop: sq, cropKeys: [ { atMs: 0, ...sq }, { atMs: 3000, ...sq, x: 0.3 } ] };
    expect(followSpan(r, 1000)).toEqual({ startMs: 0, endMs: 3000 });
    expect(followSpan(r, 1000, true)).toEqual({ startMs: 1000, endMs: 3000 });
    const tracked = [0, 500, 1000, 1500, 2000, 2500, 3000].map((atMs) => ({ atMs, ...sq, x: atMs / 10_000, tracked: true }));
    const m = mergeTrack(r, { startMs: 0, endMs: 3000 }, 1000, { ...sq, x: 0.1 }, tracked);
    expect(m.cropKeys!.map((k) => [k.atMs, !!k.tracked])).toEqual([ [0, false], [500, true], [1000, false], [1500, true], [2000, true], [2500, true], [3000, false] ]);
    expect(trackedRuns(m.cropKeys!)).toEqual([{ from: 0, to: 3000 }]);
  });
});
