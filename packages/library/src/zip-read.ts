import { inflateSync } from "fflate";

/**
 * Reads a zip a piece at a time, straight from the Blob the person picked:
 * the central directory first, then each file only when it is imported. A
 * Telegram or Reddit export can be gigabytes; reading it whole (as
 * unzipSync needs) holds it, and every file in it, in memory at once.
 * Stored files are handed on as slices of the zip itself, without a copy.
 * ZIP64 (over 4 GB, or over 65,535 files) is read too.
 */

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated; anything else cannot be read here. */
  method: number;
  encrypted: boolean;
  compressedSize: number;
  size: number;
  /** Where its local header starts. */
  offset: number;
}

const u16 = (v: DataView, at: number) => v.getUint16(at, true);
const u32 = (v: DataView, at: number) => v.getUint32(at, true);
const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true));
const view = async (blob: Blob, from: number, to: number) => new DataView(await blob.slice(from, to).arrayBuffer());

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

/** Every entry in the zip's central directory, in its order. Throws when the Blob is not a zip. */
export async function zipEntries(zip: Blob): Promise<ZipEntry[]> {
  // The end record sits in the last 22 bytes plus a comment of at most 64 KB.
  const tailFrom = Math.max(0, zip.size - (22 + MAX16));
  const tail = await view(zip, tailFrom, zip.size);
  let end = -1;
  for (let at = tail.byteLength - 22; at >= 0; at--) {
    if (u32(tail, at) === EOCD) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("not a readable zip");
  let count = u16(tail, end + 10);
  let cdSize = u32(tail, end + 12);
  let cdOffset = u32(tail, end + 16);
  if (count === MAX16 || cdSize === MAX32 || cdOffset === MAX32) {
    const locatorAt = tailFrom + end - 20;
    const locator = locatorAt >= 0 ? await view(zip, locatorAt, locatorAt + 20) : undefined;
    if (!locator || u32(locator, 0) !== ZIP64_LOCATOR) throw new Error("not a readable zip");
    const z64At = u64(locator, 8);
    const z64 = await view(zip, z64At, z64At + 56);
    if (u32(z64, 0) !== ZIP64_EOCD) throw new Error("not a readable zip");
    count = u64(z64, 32);
    cdSize = u64(z64, 40);
    cdOffset = u64(z64, 48);
  }
  const cd = await view(zip, cdOffset, cdOffset + cdSize);
  const entries: ZipEntry[] = [];
  const utf8 = new TextDecoder("utf-8");
  const latin1 = new TextDecoder("latin1");
  for (let at = 0, n = 0; n < count && at + 46 <= cd.byteLength; n++) {
    if (u32(cd, at) !== CENTRAL) throw new Error("not a readable zip");
    const flags = u16(cd, at + 8);
    const nameLen = u16(cd, at + 28);
    const extraLen = u16(cd, at + 30);
    const commentLen = u16(cd, at + 32);
    let compressedSize = u32(cd, at + 20);
    let size = u32(cd, at + 24);
    let offset = u32(cd, at + 42);
    const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + at + 46, nameLen);
    // ZIP64 sizes and offset, in this order, for the fields that are full.
    for (let e = at + 46 + nameLen; e + 4 <= at + 46 + nameLen + extraLen; ) {
      const id = u16(cd, e);
      const len = u16(cd, e + 2);
      if (id === 0x0001) {
        let p = e + 4;
        if (size === MAX32) (size = u64(cd, p)), (p += 8);
        if (compressedSize === MAX32) (compressedSize = u64(cd, p)), (p += 8);
        if (offset === MAX32) offset = u64(cd, p);
      }
      e += 4 + len;
    }
    entries.push({
      name: (flags & 0x800 ? utf8 : latin1).decode(nameBytes),
      method: u16(cd, at + 10),
      encrypted: (flags & 1) === 1,
      compressedSize,
      size,
      offset,
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** One entry's bytes, read when asked: a slice of the zip when stored, inflated when deflated. */
export async function openZipEntry(zip: Blob, entry: ZipEntry): Promise<Blob> {
  if (entry.encrypted) throw new Error("encrypted in the zip");
  const local = await view(zip, entry.offset, entry.offset + 30);
  if (u32(local, 0) !== LOCAL) throw new Error("damaged in the zip");
  const start = entry.offset + 30 + u16(local, 26) + u16(local, 28);
  const data = zip.slice(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error("packed in a way this cannot open");
  const out = inflateSync(new Uint8Array(await data.arrayBuffer()), { out: new Uint8Array(entry.size) });
  return new Blob([out.byteLength === out.buffer.byteLength ? (out.buffer as ArrayBuffer) : out.slice().buffer]);
}
