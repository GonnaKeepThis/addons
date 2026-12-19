import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { joinTracks } from "./mp4-join";

// Real fragmented files, one track each, as Reddit's streams are (made with ffmpeg; see tools/e2e/video.ts).
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, "../../../tools/e2e/fixtures", name)));
const picture = fixture("stream-picture.mp4");
const sound = fixture("stream-sound.mp4");

const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const type = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at + 4, at + 8));
/** Top-level box types in order. */
function top(b: Uint8Array): string[] {
  const out: string[] = [];
  for (let at = 0; at < b.length; at += u32(b, at)) out.push(type(b, at));
  return out;
}
/** Every place a four-letter name occurs. */
function find(b: Uint8Array, name: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 4 <= b.length; i++) if (b[i] === name.charCodeAt(0) && b[i + 1] === name.charCodeAt(1) && b[i + 2] === name.charCodeAt(2) && b[i + 3] === name.charCodeAt(3)) out.push(i);
  return out;
}

describe("joinTracks", () => {
  it("puts the sound's track beside the picture's, every fragment kept, in one well-formed file", () => {
    const joined = joinTracks(picture, sound)!;
    expect(joined).toBeDefined();
    const boxes = top(joined);
    expect(boxes.slice(0, 2)).toEqual(["ftyp", "moov"]);
    const count = (list: string[], t: string) => list.filter((x) => x === t).length;
    expect(count(boxes, "moof")).toBe(count(top(picture), "moof") + count(top(sound), "moof"));
    expect(count(boxes, "mdat")).toBe(count(boxes, "moof"));
    // The index of the picture file alone (mfra) would point at the wrong places: it is left out.
    expect(boxes).not.toContain("mfra");
    // Two tracks, each with its defaults; ids 1 and 2 wherever a fragment names its track.
    expect(find(joined, "trak")).toHaveLength(2);
    expect(find(joined, "trex").map((at) => u32(joined, at + 8))).toEqual([1, 2]);
    const ids = find(joined, "tfhd").map((at) => u32(joined, at + 8));
    expect(new Set(ids)).toEqual(new Set([1, 2]));
    // Fragments are numbered in the order they come.
    expect(find(joined, "mfhd").map((at) => u32(joined, at + 8))).toEqual(ids.map((_, i) => i + 1));
    // Not a byte of picture or sound is lost.
    const data = (b: Uint8Array) => {
      let n = 0;
      for (let at = 0; at < b.length; at += u32(b, at)) if (type(b, at) === "mdat") n += u32(b, at);
      return n;
    };
    expect(data(joined)).toBe(data(picture) + data(sound));
  });

  it("leaves its inputs as they were", () => {
    const before = picture.slice();
    const soundBefore = sound.slice();
    joinTracks(picture, sound);
    expect(picture).toEqual(before);
    expect(sound).toEqual(soundBefore);
  });

  it("answers undefined for anything that is not a one-track file in fragments", () => {
    expect(joinTracks(new Uint8Array([1, 2, 3]), sound)).toBeUndefined();
    expect(joinTracks(picture, new Uint8Array(64))).toBeUndefined();
    // Cut short in the middle of a fragment.
    expect(joinTracks(picture.subarray(0, picture.length - 300), sound)).toBeUndefined();
    // A file with two tracks already (the joined one) is not joined again.
    expect(joinTracks(joinTracks(picture, sound)!, sound)).toBeUndefined();
  });
});
