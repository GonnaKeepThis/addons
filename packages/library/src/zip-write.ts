/**
 * Writes a zip as a Blob made of the files' own Blobs, without reading them
 * into memory together. Each file is read once, a piece at a time, for its
 * checksum; the zip itself is only headers around references to the files,
 * so exporting a library of gigabytes takes as much memory as one piece.
 * The browser keeps big Blobs on disk and streams them to the download.
 *
 * Files are stored, not compressed: pictures and videos already are.
 * ZIP64 is written when it is needed (over 4 GB, or over 65,535 files), so
 * zip-read.ts and every common unzip tool can open the result.
 */

export interface ZipInput {
  name: string;
  data: Blob;
}

const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
const UTF8 = 0x800;

let table: Uint32Array | undefined;
function crcTable(): Uint32Array {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

/** CRC-32 of a Blob, read in pieces. */
export async function crc32(blob: Blob): Promise<number> {
  const t = crcTable();
  let crc = 0xffffffff;
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) crc = t[(crc ^ value[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

class Bytes {
  readonly view: DataView;
  readonly bytes: Uint8Array<ArrayBuffer>;
  at = 0;
  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }
  u16(v: number) {
    this.view.setUint16(this.at, v, true);
    this.at += 2;
  }
  u32(v: number) {
    this.view.setUint32(this.at, v >>> 0, true);
    this.at += 4;
  }
  u64(v: number) {
    this.view.setBigUint64(this.at, BigInt(v), true);
    this.at += 8;
  }
  put(b: Uint8Array) {
    this.bytes.set(b, this.at);
    this.at += b.length;
  }
}

/**
 * The zip of these files, in this order. `onFile` hears after each file is
 * read (for progress). A name given twice is written once, the first time.
 */
export async function zipBlob(
  files: Iterable<ZipInput> | AsyncIterable<ZipInput>,
  options: {
    date?: Date;
    onFile?: (done: number) => void;
    signal?: AbortSignal;
    /** A file that cannot be read (a browser lost its bytes) is left out and named here; without this, it fails the zip. */
    onUnreadable?: (name: string) => void;
  } = {},
): Promise<Blob> {
  const { time, day } = dosTime(options.date ?? new Date());
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let count = 0;
  for await (const file of files) {
    if (options.signal?.aborted) throw new DOMException("The export was stopped.", "AbortError");
    if (seen.has(file.name)) continue;
    seen.add(file.name);
    const name = encoder.encode(file.name);
    const size = file.data.size;
    let crc: number;
    try {
      crc = await crc32(file.data);
    } catch (error) {
      if (!options.onUnreadable) throw error;
      options.onUnreadable(file.name);
      continue;
    }
    const bigSize = size >= MAX32;
    const bigOffset = offset >= MAX32;
    const version = bigSize || bigOffset ? 45 : 20;

    // Local header: with ZIP64 sizes in its extra whenever the entry needs ZIP64 at all (Info-ZIP's unzip
    // checks that the local header and the central entry agree on it, offset alone included).
    const local64 = bigSize || bigOffset;
    const localExtra = local64 ? 20 : 0;
    const local = new Bytes(30 + name.length + localExtra);
    local.u32(0x04034b50);
    local.u16(version);
    local.u16(UTF8);
    local.u16(0);
    local.u16(time);
    local.u16(day);
    local.u32(crc);
    local.u32(local64 ? MAX32 : size);
    local.u32(local64 ? MAX32 : size);
    local.u16(name.length);
    local.u16(localExtra);
    local.put(name);
    if (local64) {
      local.u16(0x0001);
      local.u16(16);
      local.u64(size);
      local.u64(size);
    }

    // Central entry: ZIP64 fields only for the values that do not fit, in the order the format fixes.
    const z64 = (bigSize ? 16 : 0) + (bigOffset ? 8 : 0);
    const cdExtra = z64 ? 4 + z64 : 0;
    const entry = new Bytes(46 + name.length + cdExtra);
    entry.u32(0x02014b50);
    entry.u16(version);
    entry.u16(version);
    entry.u16(UTF8);
    entry.u16(0);
    entry.u16(time);
    entry.u16(day);
    entry.u32(crc);
    entry.u32(bigSize ? MAX32 : size);
    entry.u32(bigSize ? MAX32 : size);
    entry.u16(name.length);
    entry.u16(cdExtra);
    entry.u16(0);
    entry.u16(0);
    entry.u16(0);
    entry.u32(0);
    entry.u32(bigOffset ? MAX32 : offset);
    entry.put(name);
    if (z64) {
      entry.u16(0x0001);
      entry.u16(z64);
      if (bigSize) {
        entry.u64(size);
        entry.u64(size);
      }
      if (bigOffset) entry.u64(offset);
    }

    parts.push(local.bytes, file.data);
    central.push(entry.bytes);
    offset += local.bytes.length + size;
    count += 1;
    options.onFile?.(count);
  }

  const cdOffset = offset;
  const cdSize = central.reduce((n, e) => n + e.length, 0);
  parts.push(...central);
  const zip64 = count >= MAX16 || cdOffset >= MAX32 || cdSize >= MAX32;
  if (zip64) {
    const end64 = new Bytes(56 + 20);
    end64.u32(0x06064b50);
    end64.u64(44);
    end64.u16(45);
    end64.u16(45);
    end64.u32(0);
    end64.u32(0);
    end64.u64(count);
    end64.u64(count);
    end64.u64(cdSize);
    end64.u64(cdOffset);
    // The locator, pointing back at the record above.
    end64.u32(0x07064b50);
    end64.u32(0);
    end64.u64(cdOffset + cdSize);
    end64.u32(1);
    parts.push(end64.bytes);
  }
  const end = new Bytes(22);
  end.u32(0x06054b50);
  end.u16(0);
  end.u16(0);
  end.u16(zip64 ? MAX16 : count);
  end.u16(zip64 ? MAX16 : count);
  end.u32(zip64 ? MAX32 : cdSize);
  end.u32(zip64 ? MAX32 : cdOffset);
  end.u16(0);
  parts.push(end.bytes);
  return new Blob(parts, { type: "application/zip" });
}
