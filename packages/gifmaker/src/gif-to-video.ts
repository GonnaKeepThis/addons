import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { decodeGif, playedDelay } from "./decode-gif";
import { scrubMp4Times } from "./render-video";

/**
 * A GIF as a short muted MP4, for chats that turn a pasted GIF into a still
 * (WhatsApp Web sends a pasted GIF as a JPEG). A video keeps it moving.
 *
 * H.264 only: every chat app plays it, WebM not. A GIF shorter than
 * `minMs` is played round until it lasts that long, since a one-second
 * video in a chat is over before anyone presses play. Sizes are made even
 * and the long edge kept under `maxEdge`.
 */
export interface GifToVideoOptions {
  minMs?: number;
  maxEdge?: number;
}

const even = (n: number) => Math.max(2, n - (n % 2));

export function gifVideoSize(width: number, height: number, maxEdge = 720): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: even(Math.round(width * scale)), height: even(Math.round(height * scale)) };
}

/** How many times the GIF plays so the video lasts at least `minMs` (at most 20 rounds). */
export function roundsFor(durationMs: number, minMs: number): number {
  if (durationMs <= 0) return 1;
  return Math.min(20, Math.max(1, Math.ceil(minMs / durationMs)));
}

export async function gifToVideo(bytes: ArrayBuffer, options: GifToVideoOptions = {}): Promise<Blob> {
  if (typeof VideoEncoder === "undefined") throw new Error("This browser cannot make video files.");
  const gif = decodeGif(bytes);
  if (!gif.frames.length) throw new Error("This GIF has no frames.");
  const { width, height } = gifVideoSize(gif.width, gif.height, options.maxEdge);
  const delays = gif.frames.map((f) => playedDelay(f.delayMs));
  const loopMs = delays.reduce((a, b) => a + b, 0);
  const rounds = roundsFor(loopMs, options.minMs ?? 3000);
  const fps = Math.max(1, Math.min(60, Math.round(1000 / (loopMs / delays.length))));

  let config: VideoEncoderConfig | undefined;
  for (const codec of ["avc1.42E01F", "avc1.4D401F", "avc1.640028"]) {
    const c: VideoEncoderConfig = { codec, width, height, framerate: fps, bitrate: Math.round(Math.min(6e6, Math.max(4e5, width * height * fps * 0.14))), avc: { format: "avc" } };
    if ((await VideoEncoder.isConfigSupported(c).catch(() => undefined))?.supported) {
      config = c;
      break;
    }
  }
  if (!config) throw new Error("This browser cannot make MP4 videos.");

  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width, height, frameRate: fps }, fastStart: "in-memory" });
  let failure: unknown;
  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (failure = e) });
  encoder.configure(config);

  // The GIF's own pixels, drawn scaled onto the video's frame.
  const source = new OffscreenCanvas(gif.width, gif.height);
  const sourceCtx = source.getContext("2d");
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!sourceCtx || !ctx) throw new Error("no 2D canvas available");
  const pictures = gif.frames.map((f) => new ImageData(new Uint8ClampedArray(f.rgba), gif.width, gif.height));

  let t = 0;
  let n = 0;
  try {
    for (let round = 0; round < rounds; round++) {
      for (const [i, picture] of pictures.entries()) {
        if (failure) throw failure;
        sourceCtx.putImageData(picture, 0, 0);
        // Transparent parts become white, as a chat shows a GIF on white.
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(source, 0, 0, width, height);
        const duration = delays[i]! * 1000;
        const frame = new VideoFrame(canvas, { timestamp: t, duration });
        encoder.encode(frame, { keyFrame: n % 60 === 0 });
        frame.close();
        t += duration;
        n++;
        while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
      }
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  muxer.finalize();
  return new Blob([scrubMp4Times(muxer.target.buffer)], { type: "video/mp4" });
}
