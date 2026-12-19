import { brotliDecompressSync } from "node:zlib";

/** Node-only helper for fonts.test.ts: which code points a woff2 file draws. Never imported by the extension. */

const KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT",
  "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH",
  "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar",
  "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
];

/** The code points a woff2 file maps to glyphs. */
export function woff2CodePoints(buf: Buffer): Set<number> {
  if (buf.toString("latin1", 0, 4) !== "wOF2") throw new Error("not a woff2 file");
  const numTables = buf.readUInt16BE(12);
  const compressedLength = buf.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = buf[p++]!;
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error("bad UIntBase128");
  };
  const tables: { tag: string; offset: number; length: number }[] = [];
  let offset = 0;
  for (let i = 0; i < numTables; i++) {
    const flags = buf[p++]!;
    const tagIndex = flags & 0x3f;
    let tag: string;
    if (tagIndex === 63) {
      tag = buf.toString("latin1", p, p + 4);
      p += 4;
    } else tag = KNOWN_TAGS[tagIndex]!;
    const transform = (flags >> 6) & 3;
    const origLength = base128();
    const nullTransform = tag === "glyf" || tag === "loca" ? transform === 3 : transform === 0;
    const length = nullTransform ? origLength : base128();
    tables.push({ tag, offset, length });
    offset += length;
  }
  const data = brotliDecompressSync(buf.subarray(p, p + compressedLength));
  const cmap = tables.find((t) => t.tag === "cmap");
  if (!cmap) throw new Error("no cmap");
  const c = data.subarray(cmap.offset, cmap.offset + cmap.length);
  const points = new Set<number>();
  const n = c.readUInt16BE(2);
  for (let i = 0; i < n; i++) {
    const sub = c.readUInt32BE(4 + i * 8 + 4);
    const format = c.readUInt16BE(sub);
    if (format === 4) {
      const segX2 = c.readUInt16BE(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = c.readUInt16BE(ends + s * 2);
        const start = c.readUInt16BE(starts + s * 2);
        for (let cp = start; cp <= end && cp !== 0xffff; cp++) points.add(cp);
      }
    } else if (format === 12) {
      const groups = c.readUInt32BE(sub + 12);
      for (let g = 0; g < groups; g++) {
        const at = sub + 16 + g * 12;
        const start = c.readUInt32BE(at);
        const end = c.readUInt32BE(at + 4);
        for (let cp = start; cp <= end; cp++) points.add(cp);
      }
    }
  }
  return points;
}

