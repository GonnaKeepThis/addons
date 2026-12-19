import { describe, expect, it } from "vitest";
import { clipPalette, GifWriter, paletteColors } from "./encode";
import { decodeGif, gifFrameAt } from "./decode-gif";

const W = 32;
const H = 16;

/** A red square moving across a blue background, over a green bar that never moves. */
function frame(i: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const square = x >= i * 4 && x < i * 4 + 6 && y >= 4 && y < 10;
      const bar = y >= 13;
      px[o] = square ? 230 : bar ? 20 : 30;
      px[o + 1] = square ? 20 : bar ? 200 : 60;
      px[o + 2] = square ? 30 : bar ? 40 : 220;
      px[o + 3] = 255;
    }
  return px;
}

function encode(frames: Uint8ClampedArray[], opts: { dither?: boolean; repeat?: number } = {}) {
  const palette = clipPalette(frames, paletteColors(256));
  const w = new GifWriter({ width: W, height: H, colors: 256, dither: opts.dither ?? false, repeat: opts.repeat ?? 0 }, palette);
  for (const f of frames) w.write(w.index(f), 70);
  return w.finish();
}

const near = (a: ArrayLike<number>, b: ArrayLike<number>, tol = 24) => {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > tol) return false;
  return true;
};

describe("GifWriter", () => {
  it("round-trips frames, with unchanged pixels skipped but shown", () => {
    const frames = [0, 1, 2, 3, 4].map(frame);
    const bytes = encode(frames);
    expect(String.fromCharCode(...bytes.slice(0, 6))).toBe("GIF89a");
    const gif = decodeGif(bytes.buffer);
    expect(gif).toMatchObject({ width: W, height: H, durationMs: 350 });
    expect(gif.frames).toHaveLength(5);
    gif.frames.forEach((f, i) => expect(near(f.rgba, frames[i]!)).toBe(true));
    expect(gifFrameAt(gif, 75).startMs).toBe(70);
    expect(gifFrameAt(gif, 351).startMs).toBe(0);
  });

  it("makes still frames almost free", () => {
    const moving = encode([0, 1, 2, 3, 4, 5].map(frame)).length;
    const still = encode(Array.from({ length: 6 }, () => frame(0))).length;
    expect(still).toBeLessThan(moving);
  });

  it("writes the loop count", () => {
    const once = encode([frame(0), frame(1)], { repeat: -1 });
    const forever = encode([frame(0), frame(1)], { repeat: 0 });
    const hasNetscape = (b: Uint8Array) => new TextDecoder().decode(b).includes("NETSCAPE2.0");
    expect(hasNetscape(forever)).toBe(true);
    expect(hasNetscape(once)).toBe(false);
  });

  it("dithers without breaking the picture", () => {
    const frames = [frame(0)];
    const gif = decodeGif(encode(frames, { dither: true }).buffer);
    expect(near(gif.frames[0]!.rgba, frames[0]!, 60)).toBe(true);
  });
});
