/**
 * Joins a picture-only MP4 and a sound-only MP4 into one file, without
 * touching a single sample: sites that stream in pieces (Reddit) serve the
 * picture and the sound of a video as two fragmented MP4 files, each with
 * one track. The joined file carries both tracks, its fragments in the order
 * of their time.
 *
 * Only the shape Reddit serves is taken (one track per file, fragments whose
 * data sits right behind them); anything else answers undefined, and the
 * caller keeps the picture alone and says so.
 */

interface Box {
  type: string;
  /** Start of the box, of its content, and its end, in the file. */
  start: number;
  body: number;
  end: number;
}

const text = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 2 ** 32 + u32(b, at + 4);
const put32 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v >>> 24;
  b[at + 1] = (v >>> 16) & 255;
  b[at + 2] = (v >>> 8) & 255;
  b[at + 3] = v & 255;
};

/** The boxes between two offsets; undefined when the bytes are not boxes. */
function boxes(b: Uint8Array, from: number, to: number): Box[] | undefined {
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    if (at + 8 > to) return undefined;
    let size = u32(b, at);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > to) return undefined;
      size = u64(b, at + 8);
      body = at + 16;
    } else if (size === 0) size = to - at;
    if (size < body - at || at + size > to) return undefined;
    out.push({ type: text(b, at + 4), start: at, body, end: at + size });
    at += size;
  }
  return out;
}

const child = (b: Uint8Array, parent: Box, type: string) => boxes(b, parent.body, parent.end)?.find((x) => x.type === type);

/** A box around the given parts. */
function wrap(type: string, parts: Uint8Array[]): Uint8Array {
  const size = 8 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  put32(out, 0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

interface Fragment {
  /** Seconds from the start, for the order of the joined file. */
  time: number;
  /** The moof with the data boxes right behind it, a copy that may be changed. */
  bytes: Uint8Array;
  /** Where its moof's boxes are, inside `bytes`. */
  moof: Box;
}

interface Track {
  bytes: Uint8Array;
  top: Box[];
  moov: Box;
  trak: Box;
  trex: Box;
  id: number;
  timescale: number;
  fragments: Fragment[];
}

/** One file with one track in fragments, read apart; undefined when it is another shape. */
function readTrack(source: Uint8Array): Track | undefined {
  // A copy: ids are rewritten in place.
  const bytes = source.slice();
  const top = boxes(bytes, 0, bytes.length);
  const moov = top?.find((x) => x.type === "moov");
  if (!top || !moov) return undefined;
  const inMoov = boxes(bytes, moov.body, moov.end);
  const traks = inMoov?.filter((x) => x.type === "trak") ?? [];
  const mvex = inMoov?.find((x) => x.type === "mvex");
  if (traks.length !== 1 || !mvex) return undefined;
  const trak = traks[0]!;
  const trexes = boxes(bytes, mvex.body, mvex.end)?.filter((x) => x.type === "trex") ?? [];
  const tkhd = child(bytes, trak, "tkhd");
  const mdia = child(bytes, trak, "mdia");
  const mdhd = mdia && child(bytes, mdia, "mdhd");
  if (trexes.length !== 1 || !tkhd || !mdhd) return undefined;
  const id = u32(bytes, tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12));
  const timescale = u32(bytes, mdhd.body + (bytes[mdhd.body] === 1 ? 20 : 12));
  if (!id || !timescale) return undefined;

  const fragments: Fragment[] = [];
  for (let i = 0; i < top.length; i++) {
    if (top[i]!.type !== "moof") continue;
    let last = i;
    while (top[last + 1]?.type === "mdat") last++;
    // A fragment's data sits right behind it; anything else is not this shape.
    if (last === i) return undefined;
    const start = top[i]!.start;
    const piece = bytes.subarray(start, top[last]!.end);
    const moof: Box = { type: "moof", start: 0, body: top[i]!.body - start, end: top[i]!.end - start };
    const trafs = boxes(piece, moof.body, moof.end)?.filter((x) => x.type === "traf") ?? [];
    if (trafs.length !== 1) return undefined;
    const tfhd = child(piece, trafs[0]!, "tfhd");
    const tfdt = child(piece, trafs[0]!, "tfdt");
    if (!tfhd || !tfdt) return undefined;
    const flags = u32(piece, tfhd.body) & 0xffffff;
    // Data addressed from the start of the file would point elsewhere once joined.
    if (flags & 0x000001 || !(flags & 0x020000)) return undefined;
    if (u32(piece, tfhd.body + 4) !== id) return undefined;
    const decode = piece[tfdt.body] === 1 ? u64(piece, tfdt.body + 4) : u32(piece, tfdt.body + 4);
    fragments.push({ time: decode / timescale, bytes: piece, moof });
    i = last;
  }
  if (!fragments.length) return undefined;
  return { bytes, top, moov, trak, trex: trexes[0]!, id, timescale, fragments };
}

/** Gives the track another id, everywhere it is named. */
function renumber(track: Track, id: number): void {
  const { bytes } = track;
  const tkhd = child(bytes, track.trak, "tkhd")!;
  put32(bytes, tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12), id);
  put32(bytes, track.trex.body + 4, id);
  for (const f of track.fragments) {
    const traf = child(f.bytes, f.moof, "traf")!;
    put32(f.bytes, child(f.bytes, traf, "tfhd")!.body + 4, id);
  }
  track.id = id;
}

/**
 * The picture file with the sound file's track added, or undefined when
 * either is not a one-track fragmented MP4.
 */
export function joinTracks(picture: Uint8Array, sound: Uint8Array): Uint8Array | undefined {
  try {
    const video = readTrack(picture);
    const audio = readTrack(sound);
    if (!video || !audio) return undefined;
    renumber(audio, video.id + 1);

    const v = video.bytes;
    const ftyp = video.top.find((x) => x.type === "ftyp");
    const inMoov = boxes(v, video.moov.body, video.moov.end)!;
    const part = (b: Uint8Array, x: Box) => b.subarray(x.start, x.end);
    const moovParts: Uint8Array[] = [];
    for (const x of inMoov) {
      if (x.type === "mvhd") {
        const mvhd = v.slice(x.start, x.end);
        // The last field: the next free track id.
        put32(mvhd, mvhd.length - 4, audio.id + 1);
        moovParts.push(mvhd);
      } else if (x.type === "trak") {
        moovParts.push(part(v, x), part(audio.bytes, audio.trak));
      } else if (x.type === "mvex") {
        // Both tracks' defaults; a stated length (mehd) is the picture's alone and is left out.
        moovParts.push(wrap("mvex", [part(v, video.trex), part(audio.bytes, audio.trex)]));
      } else moovParts.push(part(v, x));
    }

    // Fragments in the order of their time, the picture first on a tie.
    const order = [...video.fragments.map((f) => ({ f, rank: 0 })), ...audio.fragments.map((f) => ({ f, rank: 1 }))].sort((a, b) => a.f.time - b.f.time || a.rank - b.rank);
    order.forEach(({ f }, i) => {
      const mfhd = child(f.bytes, f.moof, "mfhd");
      if (mfhd) put32(f.bytes, mfhd.body + 4, i + 1);
    });

    const parts = [...(ftyp ? [part(v, ftyp)] : []), wrap("moov", moovParts), ...order.map(({ f }) => f.bytes)];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  } catch {
    return undefined;
  }
}
