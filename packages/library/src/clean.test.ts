import { describe, expect, it } from "vitest";
import { stripMetadata } from "./clean";

const u8 = (...parts: (number[] | string | Uint8Array)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p])));
const has = (b: Uint8Array, text: string) => new TextDecoder("latin1").decode(b).includes(text);
const seg = (marker: number, body: number[] | string) => {
  const data = typeof body === "string" ? [...body].map((c) => c.charCodeAt(0)) : body;
  const len = data.length + 2;
  return [0xff, marker, len >> 8, len & 0xff, ...data];
};

describe("stripMetadata", () => {
  it("JPEG: drops Exif, XMP, comments and what trails the picture, keeps ICC and the scan bytes, keeps orientation", () => {
    // Big-endian Exif with Orientation = 6 and a camera make.
    const exif = u8("Exif\0\0MM\0*", [0, 0, 0, 8, 0, 2, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0x01, 0x0f, 0, 2, 0, 0, 0, 4, 0x41, 0x43, 0x4d, 0], [0, 0, 0, 0]);
    const scan = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd3, 0x56];
    const jpeg = u8(
      [0xff, 0xd8],
      seg(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0"),
      seg(0xe1, [...exif]),
      seg(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS</x:xmpmeta>"),
      seg(0xe2, "ICC_PROFILE\0\x01\x01profile"),
      seg(0xed, "Photoshop 3.0\0IPTC"),
      seg(0xfe, "shot by someone"),
      seg(0xdb, [0, 1, 2, 3]),
      seg(0xda, [1, 1, 0, 0, 63, 0]),
      scan,
      [0xff, 0xd9],
      "TRAILING-EXIF-OF-A-SECOND-PICTURE",
    );
    const out = stripMetadata(jpeg, "image/jpeg");
    expect(has(out, "ACM")).toBe(false);
    expect(has(out, "xmpmeta")).toBe(false);
    expect(has(out, "shot by")).toBe(false);
    expect(has(out, "IPTC")).toBe(false);
    expect(has(out, "TRAILING")).toBe(false);
    expect(has(out, "ICC_PROFILE")).toBe(true);
    expect(has(out, "JFIF")).toBe(true);
    // The picture data is byte for byte the same.
    const tail = u8(seg(0xdb, [0, 1, 2, 3]), seg(0xda, [1, 1, 0, 0, 63, 0]), scan, [0xff, 0xd9]);
    expect([...out.subarray(out.length - tail.length)]).toEqual([...tail]);
    // A minimal Exif with orientation 6 comes right after JFIF.
    const app1 = out.indexOf(0xe1, 2) - 1;
    expect(out[app1]).toBe(0xff);
    expect(has(out.subarray(app1, app1 + 40), "Exif")).toBe(true);
    expect(out.subarray(app1, app1 + 40).includes(6)).toBe(true);
  });

  it("JPEG: progressive scans with tables between them survive", () => {
    const jpeg = u8([0xff, 0xd8], seg(0xda, [1, 1, 0, 0, 0, 0]), [9, 9, 0xff, 0x00], seg(0xc4, [7, 7]), seg(0xda, [1, 1, 0, 1, 1, 0]), [8, 8], [0xff, 0xd9]);
    expect([...stripMetadata(jpeg, "image/jpeg")]).toEqual([...jpeg]);
  });

  it("PNG: drops text, Exif and time chunks", () => {
    const chunk = (type: string, data: string) => u8([0, 0, 0, data.length], type, data, [1, 2, 3, 4]);
    const png = u8([0x89], "PNG\r\n\x1a\n", chunk("IHDR", "0123456789abc"), chunk("tEXt", "Author\0me"), chunk("eXIf", "MM"), chunk("tIME", "1234567"), chunk("iCCP", "icc"), chunk("IDAT", "pixels"), chunk("IEND", ""));
    const out = stripMetadata(png, "image/png");
    expect(has(out, "Author")).toBe(false);
    expect(has(out, "eXIf")).toBe(false);
    expect(has(out, "tIME")).toBe(false);
    expect(has(out, "iCCP") && has(out, "IDAT") && has(out, "IEND")).toBe(true);
  });

  it("GIF: drops comments and unknown app blocks, keeps the loop", () => {
    const gif = u8(
      "GIF89a",
      [1, 0, 1, 0, 0x80, 0, 0],
      [0, 0, 0, 255, 255, 255],
      [0x21, 0xff, 11],
      "NETSCAPE2.0",
      [3, 1, 0, 0, 0],
      [0x21, 0xfe, 5],
      "hello",
      [0],
      [0x21, 0xff, 11],
      "XMP DataXMP",
      [4],
      "meta",
      [0],
      [0x21, 0xf9, 4, 0, 10, 0, 0, 0],
      [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0],
      [0x3b],
    );
    const out = stripMetadata(gif, "image/gif");
    expect(has(out, "hello")).toBe(false);
    expect(has(out, "XMP")).toBe(false);
    expect(has(out, "NETSCAPE2.0")).toBe(true);
    expect(out.length).toBe(gif.length - 9 - 20);
    expect(out.at(-1)).toBe(0x3b);
  });

  it("WebP: drops EXIF and XMP, fixes flags and size", () => {
    const chunk = (type: string, data: number[]) => u8(type, [data.length, 0, 0, 0], data, data.length & 1 ? [0] : []);
    const body = u8("WEBP", chunk("VP8X", [0x0c | 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0]), chunk("VP8L", [1, 2, 3, 4]), chunk("EXIF", [5, 6, 7]), chunk("XMP ", [8, 9]));
    const webp = u8("RIFF", [body.length, 0, 0, 0], body);
    const out = stripMetadata(webp, "image/webp");
    expect(has(out, "EXIF") || has(out, "XMP ")).toBe(false);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
    expect(out[20]).toBe(0x10);
  });

  it("MP4: hides udta and meta in place and zeroes the times", () => {
    const box = (type: string, ...inner: Uint8Array[]) => {
      const data = u8(...inner);
      const size = data.length + 8;
      return u8([size >>> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255], type, data);
    };
    const mvhd = box("mvhd", u8([0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 3, 0xe8]));
    const udta = box("udta", box("\xa9xyz", u8("+52.49+013.42/")));
    const mp4 = u8(box("ftyp", u8("isom")), box("moov", mvhd, udta), box("mdat", u8("frames")));
    const out = stripMetadata(mp4, "video/mp4");
    expect(out.length).toBe(mp4.length);
    expect(has(out, "udta")).toBe(false);
    expect(has(out, "free")).toBe(true);
    expect([...out.subarray(28, 36)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(has(out, "frames")).toBe(true);
    expect(has(out, "52.49")).toBe(false);
    // The kept original is untouched.
    expect(has(mp4, "udta")).toBe(true);
  });

  it("gives back what it cannot read", () => {
    const junk = u8("not a picture");
    expect(stripMetadata(junk, "image/jpeg")).toBe(junk);
    expect(stripMetadata(junk, "video/webm")).toBe(junk);
  });
});
