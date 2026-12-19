import type { MadeRecipe } from "@gonnakeepthis/core";
import { clockAt, playFrom, playheadAfter } from "./playback";
import {
  type AreaBox,
  areasAt,
  drawAreas,
  type CaptionBox,
  captionsAt,
  cropRect,
  drawCaptions,
  drawStickers,
  type FrameSource,
  frameSchedule,
  type Schedule,
  type StickerBox,
  stickersAt,
  VideoSource,
} from "@gonnakeepthis/gifmaker";

export interface Drawn {
  areas: AreaBox[];
  captions: CaptionBox[];
  stickers: StickerBox[];
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * Plays the picked part of the source into a canvas the way the GIF will
 * play: same frames per second, speed, direction, crop and overlays.
 *
 * A video plays live through its own <video> element going forwards; for
 * backwards and boomerang the frames of the clip are decoded once into a
 * small cache, then played from it. A GIF is already all in memory.
 */
export class Preview {
  private readonly video: HTMLVideoElement | undefined;
  private readonly url: string | undefined;
  private recipe!: MadeRecipe;
  private schedule!: Schedule;
  private playing = false;
  private raf = 0;
  private clock = 0;
  private lastTick = 0;
  /** Decoded frames for backwards play, keyed by source ms, for one crop/size. */
  private cache = new Map<number, ImageBitmap>();
  private cacheKey = "";
  private caching: AbortController | undefined;
  private target: { ctx: CanvasRenderingContext2D; width: number; height: number; full: boolean } | undefined;
  /** Source time on screen. */
  ms = 0;
  onTime: (ms: number, playing: boolean) => void = () => {};
  onDrawn: (d: Drawn) => void = () => {};

  constructor(
    readonly source: FrameSource,
    file: Blob,
  ) {
    if (source.kind === "video") {
      this.url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.src = this.url;
      v.addEventListener("seeked", () => !this.playing && this.paint());
      this.video = v;
    }
  }

  /** Where frames go. `full`: the whole picture, uncropped and without overlays (while cropping). */
  attach(ctx: CanvasRenderingContext2D, width: number, height: number, full: boolean) {
    this.target = { ctx, width, height, full };
    this.paint();
  }

  setRecipe(recipe: MadeRecipe) {
    const old = this.recipe;
    this.recipe = recipe;
    this.schedule = frameSchedule(recipe);
    if (old && (old.startMs !== recipe.startMs || old.endMs !== recipe.endMs)) {
      const ms = playheadAfter(this.ms, old, recipe);
      if (ms !== this.ms) {
        // The playhead goes along with the section, and the picture and the time show it.
        this.ms = ms;
        if (this.video && !this.playing) this.video.currentTime = ms / 1000;
        this.onTime(ms, this.playing);
      }
    } else if (!old && (this.ms < recipe.startMs || this.ms > recipe.endMs)) this.ms = recipe.startMs;
    if (this.video) this.video.playbackRate = Math.min(4, Math.max(0.25, recipe.speed));
    this.ensureCache();
    if (!this.playing) this.paint();
  }

  get isPlaying() {
    return this.playing;
  }

  private needsCache() {
    return this.source.kind === "video" && this.recipe.direction !== "forward";
  }

  private ensureCache() {
    if (!this.needsCache() || !this.target) return;
    const r = this.recipe;
    const key = JSON.stringify([r.startMs, r.endMs, r.fps, r.speed, r.crop, r.cropKeys, this.target.width, this.target.height]);
    if (key === this.cacheKey) return;
    this.cacheKey = key;
    this.caching?.abort();
    for (const b of this.cache.values()) b.close();
    this.cache = new Map();
    const controller = new AbortController();
    this.caching = controller;
    const { width, height } = this.target;
    const times = this.schedule.unique;
    void (async () => {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      for (const ms of times) {
        if (controller.signal.aborted) return;
        await this.source.drawAt(ctx, ms, cropRect(r, this.source, ms), width, height).catch(() => undefined);
        if (controller.signal.aborted) return;
        this.cache.set(ms, await createImageBitmap(canvas));
      }
    })();
  }

  private cacheReady() {
    return this.needsCache() && this.cache.size >= this.schedule.unique.length;
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.lastTick = performance.now();
    // Play goes from the playhead when it is inside the section, else from the section's start.
    this.ms = playFrom(this.ms, this.recipe);
    this.clock = clockAt(this.schedule, this.ms);
    if (this.video && !this.cacheReady()) {
      this.video.currentTime = this.ms / 1000;
      void this.video.play().catch(() => undefined);
    }
    this.loop();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.video?.pause();
    this.onTime(this.ms, false);
    this.paint();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Shows one moment (paused). */
  seek(ms: number) {
    if (this.playing) this.pause();
    this.ms = Math.max(0, Math.min(this.source.durationMs, ms));
    if (this.video) this.video.currentTime = this.ms / 1000;
    else this.paint();
    this.onTime(this.ms, false);
  }

  private loop = () => {
    if (!this.playing) return;
    const now = performance.now();
    const dt = now - this.lastTick;
    this.lastTick = now;
    const s = this.schedule;
    if (this.video && !this.cacheReady()) {
      // Live: the video element keeps time.
      const v = this.video;
      if (v.paused && !v.seeking) void v.play().catch(() => undefined);
      // Outside the section (a seek that did not take, or the section moved while playing): back to its start.
      if (!v.seeking && v.currentTime * 1000 < this.recipe.startMs - 60) v.currentTime = this.recipe.startMs / 1000;
      if (v.currentTime * 1000 >= this.recipe.endMs || v.ended) {
        if (this.recipe.plays === 1) return this.pause();
        v.currentTime = this.recipe.startMs / 1000;
      }
      this.ms = Math.round(v.currentTime * 1000);
      if (this.cacheReady()) v.pause();
    } else {
      // Scheduled: GIF sources and cached backwards play.
      const total = s.delays.reduce((a, b) => a + b, 0);
      this.clock += dt;
      if (this.recipe.plays === 1 && this.clock >= total) return this.pause();
      let t = total ? this.clock % total : 0;
      let i = 0;
      while (i < s.delays.length - 1 && t >= s.delays[i]!) t -= s.delays[i++]!;
      this.ms = s.times[i] ?? this.recipe.startMs;
    }
    this.paint();
    this.onTime(this.ms, true);
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Draws what is on screen now, with the overlays for that moment. */
  paint() {
    const t = this.target;
    if (!t || !this.recipe) return;
    const { ctx, width, height, full } = t;
    const crop: Rect = full ? { x: 0, y: 0, w: this.source.width, h: this.source.height } : cropRect(this.recipe, this.source, this.ms);
    ctx.clearRect(0, 0, width, height);
    const cached = !full && this.needsCache() ? this.cache.get(this.ms) : undefined;
    const overlays = () => {
      if (full) return this.onDrawn({ areas: [], captions: [], stickers: [] });
      const areas = drawAreas(ctx, areasAt(this.recipe.areas, this.ms), width, height);
      const stickers = drawStickers(ctx, stickersAt(this.recipe.stickers, this.ms), width, height);
      const captions = drawCaptions(ctx, captionsAt(this.recipe.captions, this.ms), width, height);
      this.onDrawn({ areas, captions, stickers });
    };
    if (cached) ctx.drawImage(cached, 0, 0, width, height);
    else if (this.video) {
      if (this.video.readyState >= 2) ctx.drawImage(this.video, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
    } else {
      // A frame that takes a moment (text being taken off it) must land under the overlays, not over them.
      const seq = ++this.paintSeq;
      void this.source.drawAt(ctx, this.ms, crop, width, height).then(() => seq === this.paintSeq && overlays());
      return;
    }
    overlays();
  }
  private paintSeq = 0;

  dispose() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.caching?.abort();
    for (const b of this.cache.values()) b.close();
    if (this.video) {
      this.video.removeAttribute("src");
      this.video.load();
    }
    if (this.url) URL.revokeObjectURL(this.url);
  }
}

/** Thumbnails for the filmstrip, from their own decoder so they never fight the preview. */
export async function filmstrip(file: Blob, source: FrameSource, fromMs: number, toMs: number, count: number, height = 54, signal?: AbortSignal): Promise<string[]> {
  const own = source.kind === "video" ? await VideoSource.open(file) : source;
  try {
    const width = Math.max(1, Math.round((height * source.width) / source.height));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      if (signal?.aborted) break;
      const ms = fromMs + ((toMs - fromMs) * (i + 0.5)) / count;
      await own.drawAt(ctx, ms, { x: 0, y: 0, w: source.width, h: source.height }, width, height);
      out.push(URL.createObjectURL(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 })));
    }
    return out;
  } finally {
    if (own !== source) own.dispose();
  }
}
