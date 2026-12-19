import { describe, expect, it } from "vitest";
import { sniffKind } from "./sources";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe("sniffKind", () => {
  it("tells GIFs, stills and videos apart by their first bytes", () => {
    expect(sniffKind(bytes(...ascii("GIF89a")))).toBe("gif");
    expect(sniffKind(bytes(0x89, ...ascii("PNG")))).toBe("still");
    expect(sniffKind(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("still");
    expect(sniffKind(bytes(...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")))).toBe("still");
    expect(sniffKind(bytes(0, 0, 0, 0x1c, ...ascii("ftypavif")))).toBe("still");
    expect(sniffKind(bytes(0, 0, 0, 0x1c, ...ascii("ftypisom")))).toBe("video");
    expect(sniffKind(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe("video");
  });
});
