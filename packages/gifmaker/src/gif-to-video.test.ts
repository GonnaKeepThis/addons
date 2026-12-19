import { describe, expect, it } from "vitest";
import { gifVideoSize, roundsFor } from "./gif-to-video";

describe("gif to video", () => {
  it("keeps sizes even and the long edge in bounds", () => {
    expect(gifVideoSize(498, 280)).toEqual({ width: 498, height: 280 });
    expect(gifVideoSize(499, 281)).toEqual({ width: 498, height: 280 });
    expect(gifVideoSize(1440, 810)).toEqual({ width: 720, height: 404 });
  });
  it("plays a short GIF round until it lasts long enough, within reason", () => {
    expect(roundsFor(800, 3000)).toBe(4);
    expect(roundsFor(5000, 3000)).toBe(1);
    expect(roundsFor(20, 3000)).toBe(20);
    expect(roundsFor(0, 3000)).toBe(1);
  });
});
