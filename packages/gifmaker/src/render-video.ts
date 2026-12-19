import type { MadeRecipe } from "@gonnakeepthis/core";
import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from "mp4-muxer";
import { ArrayBufferTarget as WebmTarget, Muxer as WebmMuxer } from "webm-muxer";
import { frameSchedule, outputSize } from "./recipe";
import { drawFrame, type RenderProgress, type RenderResult } from "./render";
import type { FrameSource } from "./sources";

type Plan =
  | { container: "mp4"; codec: string; muxCodec: "avc" | "vp9" }
  | { container: "webm"; codec: string; muxCodec: "V_VP9" | "V_VP8" };

/** MP4 with H.264 first (plays in every chat app), then WebM. */
const PLANS: Plan[] = [
  { container: "mp4", codec: "avc1.42E01F", muxCodec: "avc" },
  { container: "mp4", codec: "avc1.4D401F", muxCodec: "avc" },
  { container: "webm", codec: "vp09.00.10.08", muxCodec: "V_VP9" },
  { container: "webm", codec: "vp8", muxCodec: "V_VP8" },
];

/** H.264 wants even sizes. */
const even = (n: number) => Math.max(2, n - (n % 2));

/** Enough bits for crisp text at chat sizes, not more. */
const bitrateFor = (w: number, h: number, fps: number) => Math.round(Math.min(8e6, Math.max(4e5, w * h * fps * 0.14)));

async function pickPlan(width: number, height: number, fps: number): Promise<{ plan: Plan; config: VideoEncoderConfig } | undefined> {
  if (typeof VideoEncoder === "undefined") return undefined;
  for (const plan of PLANS) {
    const config: VideoEncoderConfig = { codec: plan.codec, width, height, bitrate: bitrateFor(width, height, fps), framerate: fps };
    if (plan.container === "mp4") config.avc = { format: "avc" };
    const support = await VideoEncoder.isConfigSupported(config).catch(() => undefined);
    if (support?.supported) return { plan, config };
  }
  return undefined;
}

/** Whether this browser can make video files at all (WebCodecs). */
export const canMakeVideo = () => typeof VideoEncoder !== "undefined";

/**
 * Renders a recipe to a muted video: MP4 (H.264) where the browser can, else
 * WebM. A fraction of a GIF's size, and what chat apps turn GIFs into anyway.
 * Plays loop in the player; `plays` only matters for GIFs.
 */
export async function renderVideo(
  source: FrameSource,
  recipe: MadeRecipe,
  options: { onProgress?: (p: RenderProgress) => void; signal?: AbortSignal } = {},
): Promise<RenderResult> {
  const size = outputSize(recipe, source);
  const width = even(size.width);
  const height = even(size.height);
  const schedule = frameSchedule(recipe);
  const fps = Math.round(1000 / (schedule.delays.reduce((a, b) => a + b, 0) / schedule.delays.length));
  const picked = await pickPlan(width, height, fps);
  if (!picked) throw new Error("This browser cannot make video files. Make a GIF instead.");
  const { plan, config } = picked;

  const mp4 = plan.container === "mp4" ? new Mp4Muxer({ target: new Mp4Target(), video: { codec: plan.muxCodec as "avc", width, height, frameRate: fps }, fastStart: "in-memory" }) : undefined;
  const webm = plan.container === "webm" ? new WebmMuxer({ target: new WebmTarget(), video: { codec: plan.muxCodec, width, height, frameRate: fps } }) : undefined;
  let failure: unknown;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => (mp4 ? mp4.addVideoChunk(chunk, meta) : webm!.addVideoChunk(chunk, meta)),
    error: (e) => (failure = e),
  });
  encoder.configure(config);

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas available");
  let t = 0;
  try {
    for (const [i, ms] of schedule.times.entries()) {
      if (options.signal?.aborted) throw new DOMException("cancelled", "AbortError");
      if (failure) throw failure;
      await drawFrame(source, recipe, ctx, ms, width, height);
      const duration = schedule.delays[i]! * 1000;
      const frame = new VideoFrame(canvas, { timestamp: t, duration });
      encoder.encode(frame, { keyFrame: i % 60 === 0 });
      frame.close();
      t += duration;
      // Keep the encoder's queue short, so memory stays flat on long clips.
      while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
      options.onProgress?.({ stage: "frames", done: (i + 1) / schedule.times.length });
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  let bytes: ArrayBuffer;
  if (mp4) {
    mp4.finalize();
    bytes = scrubMp4Times(mp4.target.buffer);
  } else {
    webm!.finalize();
    bytes = webm!.target.buffer;
  }
  return {
    file: new Blob([bytes], { type: plan.container === "mp4" ? "video/mp4" : "video/webm" }),
    width,
    height,
    frames: schedule.times.length,
    durationMs: t / 1000,
  };
}

/**
 * A clean exit: the MP4 says nothing about when or where it was made. The
 * muxer stamps the clock into mvhd, tkhd and mdhd; those become zero.
 */
export function scrubMp4Times(buffer: ArrayBuffer): ArrayBuffer {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const walk = (from: number, to: number) => {
    for (let at = from; at + 8 <= to; ) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1) {
        size = Number(view.getBigUint64(at + 8));
        header = 16;
      } else if (size === 0) size = to - at;
      if (size < header || at + size > to) return;
      const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
      if (type === "moov" || type === "trak" || type === "mdia") walk(at + header, at + size);
      else if (type === "mvhd" || type === "tkhd" || type === "mdhd") {
        const body = at + header;
        // Version 0: two 32-bit times; version 1: two 64-bit times.
        const wide = bytes[body] === 1;
        bytes.fill(0, body + 4, body + 4 + (wide ? 16 : 8));
      }
      at += size;
    }
  };
  walk(0, buffer.byteLength);
  return buffer;
}
