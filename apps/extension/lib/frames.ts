import { bytesToBase64 } from "@gonnakeepthis/ai";
import type { Capture, Frame } from "@gonnakeepthis/core";

/** Formats every vision API accepts as-is. */
const PASS_THROUGH = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
/** Long edge the APIs downscale to anyway; sending more only costs upload time. */
const MAX_EDGE = 1568;
/** Base64 grows by a third; APIs cap images at 5 MB encoded. */
const MAX_BYTES = 3.5 * 1024 * 1024;
const FRAME_COUNT = 3;
/** A decode that takes longer than this is treated as failed, so one bad file cannot stall the queue. */
const DECODE_TIMEOUT_MS = 30_000;

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000}s`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function blobToFrame(blob: Blob, mimeType: Frame["mimeType"]): Promise<Frame> {
  return { mimeType, data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) };
}

function fit(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function encode(source: CanvasImageSource, width: number, height: number): Promise<Frame> {
  const size = fit(width, height);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas available");
  ctx.drawImage(source, 0, 0, size.width, size.height);
  return blobToFrame(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 }), "image/jpeg");
}

/**
 * Animated GIF/WebP: the APIs only look at the first frame, which for a
 * reaction GIF is often the least telling one. ImageDecoder (Chrome, also in
 * workers) lets us sample frames across the animation.
 */
async function animatedFrames(file: Blob, mimeType: string): Promise<Frame[] | undefined> {
  const Decoder = (globalThis as { ImageDecoder?: typeof ImageDecoder }).ImageDecoder;
  if (!Decoder || !(await Decoder.isTypeSupported(mimeType).catch(() => false))) return undefined;
  const decoder = new Decoder({ data: file.stream(), type: mimeType });
  try {
    await decoder.tracks.ready;
    // Fed from a stream, the frame count grows while the file is read: wait
    // for the whole file, or every GIF looks like a single frame.
    await decoder.completed;
    const count = decoder.tracks.selectedTrack?.frameCount ?? 1;
    const picks = [...new Set([0, Math.floor(count / 2), count - 1])].slice(0, FRAME_COUNT);
    const frames: Frame[] = [];
    for (const frameIndex of picks) {
      const { image } = await decoder.decode({ frameIndex });
      frames.push(await encode(image, image.displayWidth, image.displayHeight));
      image.close();
    }
    return frames;
  } finally {
    decoder.close();
  }
}

/** Video frames need a <video> element: available in pages and the offscreen document. */
export async function videoFramesWithDom(file: Blob): Promise<Frame[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("the video could not be decoded"));
    });
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const times = duration > 0 ? [0.1, 0.5, 0.9].map((f) => f * duration) : [0];
    const frames: Frame[] = [];
    for (const t of times) {
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        video.currentTime = t;
        if (duration === 0) resolve();
      });
      frames.push(await encode(video, video.videoWidth, video.videoHeight));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
  }
}

export interface FrameOptions {
  /** Decodes video where this context has no DOM (the Chrome service worker). */
  videoFrames?: (file: Blob, capture: Capture) => Promise<Frame[]>;
  /**
   * Samples an animation where this context has no ImageDecoder. Chrome
   * exposes it to pages but not to service workers, so without this every
   * GIF tagged from the worker is judged by its first frame.
   */
  animationFrames?: (file: Blob, capture: Capture) => Promise<Frame[]>;
}

const hasImageDecoder = () => typeof (globalThis as { ImageDecoder?: unknown }).ImageDecoder !== "undefined";

/**
 * Turns a stored file into what a vision model accepts: small enough, in a
 * supported format, and for animations a few frames rather than the first.
 * Returns [] when nothing can be decoded; the prompt then works from the
 * conversation alone.
 */
export async function toFrames(file: Blob, capture: Capture, options: FrameOptions = {}): Promise<Frame[]> {
  const mimeType = capture.media.mimeType;
  try {
    if (mimeType.startsWith("video/")) {
      if (typeof document !== "undefined") return await withTimeout(videoFramesWithDom(file), DECODE_TIMEOUT_MS, "decoding the video");
      return (await withTimeout(options.videoFrames?.(file, capture) ?? Promise.resolve([]), DECODE_TIMEOUT_MS, "decoding the video")) ?? [];
    }
    if (capture.media.animated) {
      const sampling = !hasImageDecoder() && options.animationFrames ? options.animationFrames(file, capture) : animatedFrames(file, mimeType);
      const frames = await withTimeout(sampling, DECODE_TIMEOUT_MS, "decoding the animation").catch((error) => {
        console.warn("GonnaKeepThis: sampling the animation failed, sending its first frame", capture.id, error);
        return undefined;
      });
      if (frames?.length) return frames;
    }
    const small =
      file.size <= MAX_BYTES &&
      (capture.media.width ?? 0) <= MAX_EDGE &&
      (capture.media.height ?? 0) <= MAX_EDGE &&
      capture.media.width !== undefined;
    if (PASS_THROUGH.has(mimeType) && small) return [await blobToFrame(file, mimeType as Frame["mimeType"])];
    const bitmap = await createImageBitmap(file);
    try {
      return [await encode(bitmap, bitmap.width, bitmap.height)];
    } finally {
      bitmap.close();
    }
  } catch (error) {
    console.warn("GonnaKeepThis: could not prepare frames", capture.id, error);
    return [];
  }
}
