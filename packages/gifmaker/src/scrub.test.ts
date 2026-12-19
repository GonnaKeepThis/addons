import { describe, expect, it } from "vitest";
import { scrubMp4Times } from "./render-video";

const box = (type: string, body: number[]) => {
  const size = 8 + body.length;
  return [size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body];
};

describe("clean exit", () => {
  it("zeroes the creation and modification times inside moov", () => {
    const time = [0x65, 0x43, 0x21, 0x10];
    const mvhd = box("mvhd", [0, 0, 0, 0, ...time, ...time, 0, 0, 3, 232]);
    const mdhd = box("mdhd", [0, 0, 0, 0, ...time, ...time]);
    const file = new Uint8Array([...box("ftyp", [105, 115, 111, 109]), ...box("moov", [...mvhd, ...box("trak", box("mdia", mdhd))])]);
    const out = new Uint8Array(scrubMp4Times(file.buffer));
    const at = (needle: string) => out.findIndex((_, i) => String.fromCharCode(...out.slice(i, i + 4)) === needle);
    expect([...out.slice(at("mvhd") + 8, at("mvhd") + 16)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...out.slice(at("mvhd") + 16, at("mvhd") + 20)]).toEqual([0, 0, 3, 232]);
    expect([...out.slice(at("mdhd") + 8, at("mdhd") + 16)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
