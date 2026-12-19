import { decodeGif, type DecodedGif, gifFrameAt } from "./decode-gif";
import type { SourceInfo } from "./recipe";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Rect = { x: number; y: number; w: number; h: number };

/** Something the maker can take frames from at any time. */
export interface FrameSource extends SourceInfo {
  kind: "video" | "gif" | "still";
  /** Draws the source at `ms`, cropped to `crop`, scaled to fill width × height. */
  drawAt(ctx: Ctx, ms: number, crop: Rect, width: number, height: number): Promise<void>;
  dispose(): void;
}

const SEEK_TIMEOUT_MS = 8000;

/**
 * A video file, read frame by frame by seeking a <video> element. Works with
 * whatever the browser can play (MP4/H.264, WebM; MOV where the codec is H.264).
 */
export class VideoSource implements FrameSource {
  readonly kind = "video" as const;
  private constructor(
    readonly video: HTMLVideoElement,
    private readonly url: string,
    readonly width: number,
    readonly height: number,
    readonly durationMs: number,
  ) {}

  static async open(file: Blob): Promise<VideoSource> {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("the video took too long to open")), 20_000);
        video.onloadeddata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          reject(new Error("this browser cannot play this video"));
        };
      });
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    let duration = video.duration;
    // Some files (MediaRecorder WebM) report Infinity until the end is seen.
    if (!Number.isFinite(duration)) {
      video.currentTime = 1e9;
      // Not every such file ever says: the wait is bounded, so the editor can't hang on it.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        video.ondurationchange = () => {
          if (!Number.isFinite(video.duration)) return;
          clearTimeout(timer);
          resolve();
        };
      });
      video.ondurationchange = null;
      // Still unknown: the furthest point the browser has seen is the best length there is.
      duration = Number.isFinite(video.duration) ? video.duration : video.seekable.length ? video.seekable.end(video.seekable.length - 1) : 0;
      if (!Number.isFinite(duration)) duration = 0;
      video.currentTime = 0;
    }
    if (duration <= 0) {
      URL.revokeObjectURL(url);
      throw new Error("the video doesn't say how long it is, so it can't be cut");
    }
    if (!video.videoWidth || !video.videoHeight) {
      URL.revokeObjectURL(url);
      throw new Error("the video has no picture (sound only?)");
    }
    return new VideoSource(video, url, video.videoWidth, video.videoHeight, Math.round(duration * 1000));
  }

  private seeking: Promise<void> = Promise.resolve();

  /** Seeks one at a time; a seek resolves once the frame can be drawn. */
  seek(ms: number): Promise<void> {
    const run = async () => {
      const target = Math.min(Math.max(0, ms), Math.max(0, this.durationMs - 1)) / 1000;
      const v = this.video;
      if (Math.abs(v.currentTime - target) < 0.0005 && v.readyState >= 2) return;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("the video stopped answering")), SEEK_TIMEOUT_MS);
        v.addEventListener(
          "seeked",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        v.currentTime = target;
      });
    };
    this.seeking = this.seeking.catch(() => undefined).then(run);
    return this.seeking;
  }

  async drawAt(ctx: Ctx, ms: number, crop: Rect, width: number, height: number): Promise<void> {
    await this.seek(ms);
    ctx.drawImage(this.video, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  }

  dispose(): void {
    this.video.removeAttribute("src");
    this.video.load();
    URL.revokeObjectURL(this.url);
  }
}

/** An existing GIF, decoded up front, so trimming and speeding up an old GIF works the same way. */
export class GifSource implements FrameSource {
  readonly kind = "gif" as const;
  private readonly canvas: OffscreenCanvas;
  private readonly ctx: OffscreenCanvasRenderingContext2D;
  private shown: Uint8ClampedArray | undefined;

  constructor(readonly gif: DecodedGif) {
    this.canvas = new OffscreenCanvas(gif.width, gif.height);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas available");
    this.ctx = ctx;
  }

  static async open(file: Blob): Promise<GifSource> {
    return new GifSource(decodeGif(await file.arrayBuffer()));
  }

  get width() {
    return this.gif.width;
  }
  get height() {
    return this.gif.height;
  }
  get durationMs() {
    return this.gif.durationMs;
  }

  async drawAt(ctx: Ctx, ms: number, crop: Rect, width: number, height: number): Promise<void> {
    const frame = gifFrameAt(this.gif, ms);
    if (frame.rgba !== this.shown) {
      this.ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba), this.gif.width, this.gif.height), 0, 0);
      this.shown = frame.rgba;
    }
    ctx.drawImage(this.canvas, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  }

  dispose(): void {
    this.shown = undefined;
  }
}

/** How long a still "plays": one frame, so every timed thing in a recipe still works. */
export const STILL_MS = 100;

/** A still picture (PNG, JPEG, WebP, AVIF...), edited like a one-frame clip. */
export class StillSource implements FrameSource {
  readonly kind = "still" as const;
  readonly durationMs = STILL_MS;
  private constructor(
    private readonly bitmap: ImageBitmap,
    /** The file's type, so the result keeps it: a photo stays a JPEG. */
    readonly mimeType: string,
  ) {}

  static async open(file: Blob): Promise<StillSource> {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error("this browser cannot read this picture");
    }
    return new StillSource(bitmap, file.type || "image/png");
  }

  get width() {
    return this.bitmap.width;
  }
  get height() {
    return this.bitmap.height;
  }

  async drawAt(ctx: Ctx, _ms: number, crop: Rect, width: number, height: number): Promise<void> {
    ctx.drawImage(this.bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  }

  dispose(): void {
    this.bitmap.close();
  }
}

/** What a file's first bytes say it is. */
export function sniffKind(head: Uint8Array): "gif" | "still" | "video" {
  const at = (i: number, ...b: number[]) => b.every((v, k) => head[i + k] === v);
  if (at(0, 0x47, 0x49, 0x46)) return "gif";
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "still"; // PNG
  if (at(0, 0xff, 0xd8, 0xff)) return "still"; // JPEG
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "still"; // WebP
  if (at(4, 0x66, 0x74, 0x79, 0x70) && (at(8, 0x61, 0x76, 0x69, 0x66) || at(8, 0x61, 0x76, 0x69, 0x73))) return "still"; // AVIF
  if (at(0, 0x42, 0x4d)) return "still"; // BMP
  return "video";
}

/** Opens a video, a GIF or a still picture by its bytes. */
export async function openSource(file: Blob): Promise<FrameSource> {
  const kind = sniffKind(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  return kind === "gif" ? GifSource.open(file) : kind === "still" ? StillSource.open(file) : VideoSource.open(file);
}
