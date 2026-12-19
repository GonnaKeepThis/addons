import { describe, expect, it } from "vitest";
// Reference vectors: anything that computes this hash with this code must give these.
import vectors from "../testdata/dhash-vectors.json";
import { DHASH_HEIGHT, DHASH_WIDTH, dHashFromGray, hammingDistance, rgbaToGray } from "./phash";

const gradient = (f: (x: number, y: number) => number) =>
  Array.from({ length: DHASH_WIDTH * DHASH_HEIGHT }, (_, i) => f(i % DHASH_WIDTH, Math.floor(i / DHASH_WIDTH)));

describe("dHash", () => {
  it("is 16 hex chars and stable under brightness changes", () => {
    const img = gradient((x, y) => (x * 37 + y * 11) % 255);
    const brighter = img.map((v) => v * 0.8 + 30);
    const a = dHashFromGray(img);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(hammingDistance(a, dHashFromGray(brighter))).toBe(0);
  });

  it("tells different pictures apart", () => {
    const rising = dHashFromGray(gradient((x) => x * 20));
    const falling = dHashFromGray(gradient((x) => 200 - x * 20));
    expect(rising).toBe("ffffffffffffffff");
    expect(falling).toBe("0000000000000000");
    expect(hammingDistance(rising, falling)).toBe(64);
  });

  it("converts RGBA to luminance", () => {
    expect(rgbaToGray([255, 255, 255, 255, 0, 0, 0, 255])).toEqual([255, 0]);
  });
});

describe("shared dHash vectors", () => {
  it("match the reference vectors", () => {
    for (const v of vectors.vectors) expect(dHashFromGray(v.gray)).toBe(v.dhash);
  });
});
