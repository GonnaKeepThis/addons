import { describe, expect, it } from "vitest";
import { type Frame, letteringOf, plateFor, readingScale, tidyLines } from "./reading";

/** A frame of one colour with rectangles painted on it. */
function frame(width: number, height: number, ground: [number, number, number], rects: { x: number; y: number; w: number; h: number; c: [number, number, number] }[]): Frame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) data.set([...ground, 255], p * 4);
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) data.set([...r.c, 255], (y * width + x) * 4);
  return { data, width, height };
}

const WHITE: [number, number, number] = [250, 250, 250];
const BLACK: [number, number, number] = [10, 10, 10];
const PHOTO: [number, number, number] = [120, 90, 60];
/** A row of `n` letter-like blocks (an "I" each, 6 wide, 20 high) starting at x, y. */
const letters = (n: number, x: number, y: number, c: [number, number, number]) =>
  Array.from({ length: n }, (_, i) => ({ x: x + i * 12, y, w: 6, h: 20, c }));

describe("lettering for the reader", () => {
  it("keeps a row of letters and drops a panel and specks of the same ink", () => {
    const f = frame(300, 200, PHOTO, [
      ...letters(5, 20, 20, WHITE),
      { x: 200, y: 0, w: 100, h: 200, c: WHITE }, // a white panel in the photo
      { x: 100, y: 150, w: 3, h: 3, c: WHITE }, // a speck
      { x: 20, y: 120, w: 6, h: 20, c: WHITE }, // a lone stroke, not in a row
    ]);
    const { letters: n, box } = letteringOf(f, "light");
    expect(n).toBe(5);
    expect(box).toEqual({ x: 20, y: 20, w: 54, h: 20 });
  });

  it("hands over nothing when a frame has no lettering of an ink", () => {
    expect(plateFor(frame(120, 80, PHOTO, []), "light")).toBeUndefined();
    expect(plateFor(frame(120, 80, PHOTO, letters(5, 10, 10, WHITE)), "dark")).toBeUndefined();
  });

  it("reads a photo's letters as black on white, and a plain ground as it is (dark letters stay dark)", () => {
    const onPhoto = plateFor(frame(200, 100, PHOTO, letters(5, 30, 30, WHITE)), "light")!;
    const grey = new Set<number>();
    for (let i = 0; i < onPhoto.data.length; i += 4) grey.add(onPhoto.data[i]!);
    expect([...grey].sort((a, b) => a - b)).toEqual([0, 255]);

    const caption = plateFor(frame(200, 100, WHITE, letters(5, 30, 30, BLACK)), "dark")!;
    // The grey picture itself: white ground stays light, letters dark.
    expect(caption.data[0]).toBeGreaterThan(200);
    const mid = ((caption.height >> 1) * caption.width + 0) * 4;
    expect(caption.data[mid]).toBeGreaterThan(200);
  });

  it("finds yellow subtitles", () => {
    expect(letteringOf(frame(200, 100, PHOTO, letters(4, 30, 60, [255, 225, 70])), "yellow").letters).toBe(4);
  });

  it("scales small frames up, at most three times, and leaves big ones", () => {
    expect(readingScale(300, 200)).toBe(3);
    expect(readingScale(600, 400)).toBe(1.5);
    expect(readingScale(800, 800)).toBe(1);
    expect(readingScale(1600, 900)).toBe(1);
  });

  it("keeps sure lines with a real word, once each", () => {
    expect(
      tidyLines([
        { text: " DEPLOY  ON FRIDAY ", confidence: 91 },
        { text: "deploy on friday", confidence: 88 },
        { text: "| ; .", confidence: 95 },
        { text: "x", confidence: 99 },
        { text: "WHAT COULD GO WRONG", confidence: 40 },
        { text: "ce faci, mă?", confidence: 70 },
      ]),
    ).toBe("DEPLOY ON FRIDAY\nce faci, mă?");
  });
});
