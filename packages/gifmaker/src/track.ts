import type { CropKey } from "@gonnakeepthis/core";
import type { FrameSource } from "./sources";

/** A greyscale picture, one float per pixel. */
export interface Gray {
  data: Float32Array;
  width: number;
  height: number;
}

export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Gray {
  const data = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) data[i] = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
  return { data, width, height };
}

export function cutOut(g: Gray, x: number, y: number, w: number, h: number): Gray {
  const data = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = g.data[(y + j) * g.width + (x + i)] ?? 0;
  return { data, width: w, height: h };
}

/** Running sums for the mean and spread of any window in O(1). */
function integrals(g: Gray) {
  const w = g.width + 1;
  const sum = new Float64Array(w * (g.height + 1));
  const sq = new Float64Array(w * (g.height + 1));
  for (let y = 0; y < g.height; y++) {
    let rs = 0;
    let rq = 0;
    for (let x = 0; x < g.width; x++) {
      const v = g.data[y * g.width + x]!;
      rs += v;
      rq += v * v;
      sum[(y + 1) * w + x + 1] = sum[y * w + x + 1]! + rs;
      sq[(y + 1) * w + x + 1] = sq[y * w + x + 1]! + rq;
    }
  }
  const box = (a: Float64Array, x: number, y: number, bw: number, bh: number) => a[(y + bh) * w + x + bw]! - a[y * w + x + bw]! - a[(y + bh) * w + x]! + a[y * w + x]!;
  return { sum: (x: number, y: number, bw: number, bh: number) => box(sum, x, y, bw, bh), sq: (x: number, y: number, bw: number, bh: number) => box(sq, x, y, bw, bh) };
}

export interface Match {
  /** Top left of the best window. */
  x: number;
  y: number;
  /** Normalised cross-correlation, -1..1; above ~0.6 is a good match. */
  score: number;
}

/**
 * Where `tpl` best fits in `frame`, searching `radius` pixels around (x, y):
 * normalised cross-correlation, so lighting changes do not throw it.
 * Every position is tried: the analysis picture is small.
 */
export function matchTemplate(frame: Gray, tpl: Gray, x: number, y: number, radius: number): Match {
  const { sum, sq } = integrals(frame);
  const n = tpl.width * tpl.height;
  let tMean = 0;
  for (const v of tpl.data) tMean += v;
  tMean /= n;
  const t = new Float32Array(n);
  let tVar = 0;
  for (let i = 0; i < n; i++) {
    t[i] = tpl.data[i]! - tMean;
    tVar += t[i]! * t[i]!;
  }
  const maxX = frame.width - tpl.width;
  const maxY = frame.height - tpl.height;
  const score = (px: number, py: number) => {
    const s = sum(px, py, tpl.width, tpl.height);
    const v = sq(px, py, tpl.width, tpl.height) - (s * s) / n;
    if (v <= 1e-6 || tVar <= 1e-6) return 0;
    let cross = 0;
    for (let j = 0; j < tpl.height; j++) {
      const row = (py + j) * frame.width + px;
      const trow = j * tpl.width;
      for (let i = 0; i < tpl.width; i++) cross += t[trow + i]! * frame.data[row + i]!;
    }
    return cross / Math.sqrt(v * tVar);
  };
  let best: Match = { x: Math.max(0, Math.min(maxX, Math.round(x))), y: Math.max(0, Math.min(maxY, Math.round(y))), score: -2 };
  const scan = (cx: number, cy: number, r: number, step: number) => {
    for (let py = Math.max(0, cy - r); py <= Math.min(maxY, cy + r); py += step)
      for (let px = Math.max(0, cx - r); px <= Math.min(maxX, cx + r); px += step) {
        const s = score(px, py);
        if (s > best.score) best = { x: px, y: py, score: s };
      }
  };
  scan(best.x, best.y, Math.round(radius), 1);
  return best;
}

/** One followed position: the centre of what is followed, in shares of the picture. */
export interface TrackPoint {
  ms: number;
  cx: number;
  cy: number;
  score: number;
}

export interface FollowOptions {
  /** Time between looks. Default 100 ms. */
  stepMs?: number;
  /** Width of the analysis picture; default chosen so the followed thing is ~40 px wide. */
  analysisWidth?: number;
  /** Below this match the thing counts as lost and following stops. Default 0.35. */
  lostBelow?: number;
  onProgress?: (share: number) => void;
  signal?: AbortSignal;
}

/**
 * Follows what is in `box` (shares of the picture) from `fromMs` to `toMs`
 * (either direction). Returns a point per step until the end or until the
 * thing is lost. `read` gives the picture at a time in the analysis size.
 */
export async function followFrames(
  read: (ms: number) => Promise<Gray>,
  box: { x: number; y: number; w: number; h: number },
  fromMs: number,
  toMs: number,
  opts: FollowOptions & { width: number; height: number },
): Promise<{ points: TrackPoint[]; lostAt?: number }> {
  const step = (opts.stepMs ?? 100) * (toMs >= fromMs ? 1 : -1);
  const lostBelow = opts.lostBelow ?? 0.35;
  const first = await read(fromMs);
  const W = first.width;
  const H = first.height;
  const tw = Math.max(6, Math.min(W - 2, Math.round(box.w * W)));
  const th = Math.max(6, Math.min(H - 2, Math.round(box.h * H)));
  let x = Math.max(0, Math.min(W - tw, Math.round(box.x * W)));
  let y = Math.max(0, Math.min(H - th, Math.round(box.y * H)));
  const original = cutOut(first, x, y, tw, th);
  let tpl = original;
  const points: TrackPoint[] = [{ ms: fromMs, cx: (x + tw / 2) / W, cy: (y + th / 2) / H, score: 1 }];
  const total = Math.abs(toMs - fromMs) || 1;
  for (let ms = fromMs + step; step > 0 ? ms <= toMs : ms >= toMs; ms += step) {
    if (opts.signal?.aborted) break;
    const frame = await read(ms);
    const radius = Math.max(4, Math.round(Math.max(tw, th) * 0.6));
    let m = matchTemplate(frame, tpl, x, y, radius);
    // Against drift: the first look, when it fits as well.
    if (tpl !== original) {
      const o = matchTemplate(frame, original, x, y, radius);
      if (o.score >= m.score - 0.02) m = o;
    }
    if (m.score < lostBelow) return { points, lostAt: ms };
    x = m.x;
    y = m.y;
    points.push({ ms, cx: (x + tw / 2) / W, cy: (y + th / 2) / H, score: m.score });
    // The look slowly adapts as the thing turns or the light changes.
    if (m.score > 0.7) {
      const now = cutOut(frame, x, y, tw, th);
      const data = new Float32Array(tpl.data.length);
      for (let i = 0; i < data.length; i++) data[i] = tpl.data[i]! * 0.85 + now.data[i]! * 0.15;
      tpl = { data, width: tw, height: th };
    }
    opts.onProgress?.(Math.abs(ms - fromMs) / total);
  }
  return { points };
}

/**
 * Smooths a track both ways (no lag). `steady` is like a calm camera;
 * `tight` keeps the thing centred.
 */
export function smoothTrack(points: TrackPoint[], how: "steady" | "tight" = "steady"): TrackPoint[] {
  const a = how === "steady" ? 0.25 : 0.65;
  const pass = (list: TrackPoint[]) => {
    const out: TrackPoint[] = [];
    let cx = list[0]?.cx ?? 0;
    let cy = list[0]?.cy ?? 0;
    for (const p of list) {
      cx += (p.cx - cx) * a;
      cy += (p.cy - cy) * a;
      out.push({ ...p, cx, cy });
    }
    return out;
  };
  return pass(pass(points).reverse()).reverse();
}

/** Crop points from a track: the crop box centred on each point, kept inside the picture. */
export function trackToKeys(points: TrackPoint[], crop: { w: number; h: number }): CropKey[] {
  return points
    .map((p) => ({
      atMs: Math.round(p.ms),
      w: crop.w,
      h: crop.h,
      x: Math.min(1 - crop.w, Math.max(0, p.cx - crop.w / 2)),
      y: Math.min(1 - crop.h, Math.max(0, p.cy - crop.h / 2)),
      tracked: true,
    }))
    .sort((a, b) => a.atMs - b.atMs);
}

/**
 * "Follow this": follows what sits in the middle of the crop at `atMs`,
 * forward to `endMs` and back to `startMs`, and returns crop points for the
 * whole clip. The middle half of the box is what is followed, so the
 * background around a face does not hold it in place.
 */
export async function followCrop(
  source: FrameSource,
  crop: { x: number; y: number; w: number; h: number },
  atMs: number,
  range: { startMs: number; endMs: number },
  opts: FollowOptions & { how?: "steady" | "tight" } = {},
): Promise<{ keys: CropKey[]; points: TrackPoint[]; lostAt: number[] }> {
  const inner = { x: crop.x + crop.w / 4, y: crop.y + crop.h / 4, w: crop.w / 2, h: crop.h / 2 };
  const boxPx = inner.w * source.width;
  const width = opts.analysisWidth ?? Math.round(Math.min(source.width, Math.max(96, Math.min(360, (source.width * 40) / Math.max(1, boxPx)))));
  const height = Math.max(8, Math.round((width * source.height) / source.width));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const full = { x: 0, y: 0, w: source.width, h: source.height };
  const read = async (ms: number) => {
    await source.drawAt(ctx, ms, full, width, height);
    return toGray(ctx.getImageData(0, 0, width, height).data, width, height);
  };
  const forwardShare = (range.endMs - atMs) / Math.max(1, range.endMs - range.startMs);
  const forward = await followFrames(read, inner, atMs, range.endMs, {
    ...opts,
    width,
    height,
    onProgress: (s) => opts.onProgress?.(s * forwardShare),
  });
  const back =
    atMs > range.startMs && !opts.signal?.aborted
      ? await followFrames(read, inner, atMs, range.startMs, { ...opts, width, height, onProgress: (s) => opts.onProgress?.(forwardShare + s * (1 - forwardShare)) })
      : { points: [] as TrackPoint[] };
  const all = [...back.points.slice(1).reverse(), ...forward.points];
  const lostAt = [forward.lostAt, "lostAt" in back ? back.lostAt : undefined].filter((v): v is number => v !== undefined);
  return { keys: trackToKeys(smoothTrack(all, opts.how), crop), points: all, lostAt };
}
