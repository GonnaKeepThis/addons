import { describe, expect, it } from "vitest";
import { eraseInk, inkForReading, isInk } from "./lift";

/** A soft gradient with a white bar outlined in black in the middle, like meme lettering. */
function picture(W: number, H: number) {
  const px = new Uint8ClampedArray(W * H * 4);
  const bg = (x: number, y: number) => [40 + x, 90 + y, 120];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inBar = x >= 20 && x < 60 && y >= 18 && y < 30;
      const inOutline = x >= 18 && x < 62 && y >= 16 && y < 32;
      const [r, g, b] = inBar ? [255, 255, 255] : inOutline ? [0, 0, 0] : bg(x, y);
      px.set([r!, g!, b!, 255], i);
    }
  return { px, bg };
}

describe("lift the text", () => {
  it("knows meme ink from colour", () => {
    expect(isInk(250, 248, 252, "light")).toBe(true);
    expect(isInk(250, 200, 200, "light")).toBe(false);
    expect(isInk(10, 12, 8, "dark")).toBe(true);
    expect(isInk(10, 12, 8, "light")).toBe(false);
  });

  it("reads only the lettering, as black on white", () => {
    const { px } = picture(80, 48);
    const out = inkForReading(px, "light");
    const at = (x: number, y: number) => out[(y * 80 + x) * 4];
    expect(at(30, 20)).toBe(0);
    expect(at(19, 17)).toBe(255);
    expect(at(2, 2)).toBe(255);
  });

  it("takes the lettering and its outline out and fills from what is around", () => {
    const W = 80;
    const H = 48;
    const { px, bg } = picture(W, H);
    const n = eraseInk(px, W, H, { x: 20, y: 18, w: 40, h: 12 }, "light");
    expect(n).toBeGreaterThan(40 * 12);
    for (const [x, y] of [[30, 22], [19, 17], [61, 31]] as const) {
      const i = (y * W + x) * 4;
      const want = bg(x, y);
      // No white or black left: close to the gradient underneath.
      expect(Math.abs(px[i]! - want[0]!)).toBeLessThan(25);
      expect(Math.abs(px[i + 1]! - want[1]!)).toBeLessThan(25);
    }
    // Outside the reach nothing changes.
    expect([...px.slice(0, 4)]).toEqual([40, 90, 120, 255]);
  });

  it("does nothing where there is no lettering", () => {
    const { px } = picture(80, 48);
    const before = px.slice();
    expect(eraseInk(px, 80, 48, { x: 0, y: 0, w: 10, h: 10 }, "light")).toBe(0);
    expect(px).toEqual(before);
  });
});

describe("pasting cleaned areas back", () => {
  it("takes only the areas from the cleaned copy", async () => {
    const { pasteAreas } = await import("./lift");
    const W = 100;
    const H = 100;
    const base = new Uint8ClampedArray(W * H * 4).fill(0);
    const patch = new Uint8ClampedArray(W * H * 4).fill(200);
    pasteAreas(base, patch, W, H, [{ x: 0.4, y: 0.4, w: 0.2, h: 0.1, ink: "light" }]);
    expect(base[(45 * W + 50) * 4]).toBe(200);
    expect(base[(5 * W + 5) * 4]).toBe(0);
    expect(base[(90 * W + 90) * 4]).toBe(0);
  });
});
