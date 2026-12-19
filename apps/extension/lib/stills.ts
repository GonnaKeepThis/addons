import type { Capture } from "@gonnakeepthis/core";
import { type FrameOptions, toFrames } from "./frames";

export function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * A still to draw from: the file itself (createImageBitmap decodes the first
 * frame of a GIF or WebP), or for videos a decoded middle frame.
 */
export async function stillSource(file: Blob, capture: Capture, options: FrameOptions = {}): Promise<Blob | undefined> {
  if (!capture.media.mimeType.startsWith("video/")) return file;
  const frames = await toFrames(file, capture, options);
  const frame = frames[Math.floor(frames.length / 2)];
  return frame ? base64ToBlob(frame.data, frame.mimeType) : undefined;
}

/** Draws `source` scaled so its long edge is at most `maxEdge` (no limit when undefined). */
export async function drawStill(source: Blob, maxEdge: number | undefined, type: string, quality?: number): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  try {
    const scale = maxEdge ? Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height)) : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas available");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, w, h);
    return await canvas.convertToBlob({ type, quality });
  } finally {
    bitmap.close();
  }
}

/** Long edge of stored thumbnails: sharp in a 200 px grid cell on a 2x screen. */
export const THUMB_EDGE = 384;

export const makeThumbnail = (source: Blob) => drawStill(source, THUMB_EDGE, "image/webp", 0.78);
