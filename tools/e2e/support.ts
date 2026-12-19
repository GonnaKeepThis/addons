/** Shared by the e2e scripts. */
import { deflateSync } from "node:zlib";

/** Runs in the library page: the stored record once its thumbnail and hash exist, else false. */
export async function readBack() {
  const db: IDBDatabase = await new Promise((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const all = <T,>(store: string) =>
    new Promise<T[]>((ok, fail) => {
      if (!db.objectStoreNames.contains(store)) return ok([]);
      const req = db.transaction(store).objectStore(store).getAll();
      req.onsuccess = () => ok(req.result as T[]);
      req.onerror = () => fail(req.error);
    });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const captures = await all<any>("captures");
  // Bytes in the row since the 5,000-picture work; a Blob before.
  const thumbs = await all<{ thumb?: Blob; bytes?: ArrayBuffer }>("thumbs");
  const files = await all<{ file: Blob }>("files");
  db.close();
  const capture = captures[0];
  if (!capture?.perceptualHash || !thumbs[0]) return false;
  return { count: captures.length, capture, thumbBytes: thumbs[0].bytes?.byteLength ?? thumbs[0].thumb?.size ?? 0, files: files.length };
}

/** A small RGB PNG with a gradient, so decoding and hashing have real pixels. */
export function gradientPng(width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 3] = (x * 255) / width;
      raw[row + 2 + x * 3] = (y * 255) / height;
      raw[row + 3 + x * 3] = ((x ^ y) & 0x20) * 4;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
