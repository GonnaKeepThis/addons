import { z } from "zod";
import type { CaptureContext, CaptureSource, MadeRecipe } from "@gonnakeepthis/core";
import { isStoreBuild } from "./parked";

/**
 * Taking from a video that plays in a page (YouTube first): keep the frame
 * on screen, or cut a few seconds of it into the maker. Never the whole
 * video. The page's own player plays; the add-on reads the picture it shows
 * (a canvas for a frame, the element's captureStream for a cut), so nothing
 * is downloaded from the site.
 *
 * This file holds the words, limits, messages and pure helpers shared by the
 * content script (entrypoints/video.content.ts), the worker, the popup and
 * the maker.
 */

/** The content script, injected by the popup or the Keep key (activeTab), or registered for YouTube under Sites. */
export const VIDEO_SCRIPT = "/content-scripts/video.js";

/** Longest cut: reactions are short, and this is not a video saver. */
export const MAX_CUT_MS = 15_000;
export const MIN_CUT_MS = 500;
/** What is marked when the strip opens: the moment you just saw. */
export const DEFAULT_CUT_MS = 5_000;
/** The strip's view: this much before where you paused, and after. */
export const VIEW_BEFORE_MS = 20_000;
export const VIEW_AFTER_MS = 10_000;
/** Recording quality: plenty for a GIF of a few hundred pixels, small enough to pass to the maker. */
export const RECORD_BITS_PER_SECOND = 4_000_000;

/** Popup or worker to the content script. */
export const VIDEO_HERE_MESSAGE = "gonnakeepthis/video-here";
export const VIDEO_ACT_MESSAGE = "gonnakeepthis/video-act";
/** Content script to worker. */
export const VIDEO_FRAME_MESSAGE = "gonnakeepthis/video-frame";
export const VIDEO_CLIP_MESSAGE = "gonnakeepthis/video-clip";
/** Content script to worker: open the Sites sheet at YouTube. */
export const VIDEO_OFFER_MESSAGE = "gonnakeepthis/video-offer";

export type VideoAct = "frame" | "cut";

export interface VideoHere {
  /** A video big enough to take from is in the page. */
  video: boolean;
  /** Protected (DRM): nothing can be read from it. */
  locked?: boolean;
  site?: string;
}

/** Tried in daily builds first: store builds offer none of it until it ships. */
export const videoTakesOffered = (): boolean => !isStoreBuild();

const pageUrl = z.string().url().max(2048).refine((u) => /^https?:\/\//.test(u), "a web page");
const dataUrl = (type: RegExp, max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => type.test(s.slice(0, 40)), "wrong kind of data");
const about = {
  page: pageUrl,
  title: z.string().max(400).optional(),
  channel: z.string().max(200).optional(),
};

export const VideoFrameSchema = z.object({
  type: z.literal(VIDEO_FRAME_MESSAGE),
  ...about,
  atMs: z.number().int().nonnegative().max(48 * 3600 * 1000),
  width: z.number().int().positive().max(8192),
  // A 4K JPEG fits easily; anything bigger is not a frame.
  data: dataUrl(/^data:image\/(jpeg|png|webp);base64,/, 30_000_000),
});
export type VideoFrameRequest = z.infer<typeof VideoFrameSchema>;

export const VideoClipSchema = z.object({
  type: z.literal(VIDEO_CLIP_MESSAGE),
  ...about,
  startMs: z.number().int().nonnegative().max(48 * 3600 * 1000),
  endMs: z.number().int().nonnegative().max(48 * 3600 * 1000),
  // 15 s at 4 Mbit/s is ~7.5 MB, ~10 MB as base64; room for bursts.
  data: dataUrl(/^data:video\/(mp4|webm)[;,]/, 40_000_000),
});
export type VideoClipRequest = z.infer<typeof VideoClipSchema>;

export const VideoOfferSchema = z.object({ type: z.literal(VIDEO_OFFER_MESSAGE) });

/** A YouTube video's id, from any of its addresses (watch, youtu.be, Shorts, embed, live). */
export function youtubeId(address: string | undefined): string | undefined {
  if (!address) return undefined;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  const ok = (id: string | null | undefined) => (id && /^[\w-]{11}$/.test(id) ? id : undefined);
  if (host === "youtu.be") return ok(url.pathname.slice(1).split("/")[0]);
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") return undefined;
  if (url.pathname === "/watch") return ok(url.searchParams.get("v"));
  return ok(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(url.pathname)?.[1]);
}

/** The page's address that opens the video at that moment, without what the site adds for itself. */
export function momentUrl(page: string, atMs: number): string {
  const s = Math.max(0, Math.floor(atMs / 1000));
  const id = youtubeId(page);
  if (id) return `https://www.youtube.com/watch?v=${id}${s ? `&t=${s}s` : ""}`;
  const url = new URL(page);
  url.hash = s ? `t=${s}` : "";
  return url.toString();
}

/** "youtube", or the page's host for any other player. */
export function videoSite(page: string): string {
  if (youtubeId(page)) return "youtube";
  try {
    return new URL(page).hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

/** Where a take came from: the video at its moment, its title and channel. */
export function takeSource(t: { page: string; title?: string; channel?: string }, atMs: number): { source: CaptureSource; context: CaptureContext } {
  const permalink = momentUrl(t.page, atMs);
  const title = t.title?.trim();
  return {
    // Made pictures never use originalMediaUrl as their address (core skips made items); the video is all there is.
    source: { site: videoSite(t.page), permalink, originalMediaUrl: permalink, nsfw: false, ...(t.channel?.trim() ? { author: t.channel.trim() } : {}) },
    context: { replies: [], ...(title ? { postTitle: title } : {}) },
  };
}

/** A kept frame is a made still: the moment it was taken, at the size it was shown. */
export function frameRecipe(atMs: number, width: number): MadeRecipe {
  return { startMs: atMs, endMs: atMs, fps: 1, width, speed: 1, direction: "forward", plays: 0, colors: 256, dither: false, captions: [], stickers: [], format: "image" };
}

/** The bit marked when the strip opens: the last few seconds before the pause. */
export function defaultMark(nowMs: number, durationMs: number): { startMs: number; endMs: number } {
  const end = Math.min(Math.max(nowMs, Math.min(DEFAULT_CUT_MS, durationMs)), durationMs);
  return { startMs: Math.max(0, end - DEFAULT_CUT_MS), endMs: end };
}

/** The part of the video the strip shows. */
export function stripView(nowMs: number, durationMs: number): { fromMs: number; toMs: number } {
  let from = nowMs - VIEW_BEFORE_MS;
  let to = nowMs + VIEW_AFTER_MS;
  if (from < 0) {
    to -= from;
    from = 0;
  }
  if (to > durationMs) {
    from = Math.max(0, from - (to - durationMs));
    to = durationMs;
  }
  return { fromMs: from, toMs: to };
}

/** Moves one end of the mark, keeping it inside the video, at least MIN_CUT_MS and at most MAX_CUT_MS long. */
export function moveMark(mark: { startMs: number; endMs: number }, end: "start" | "end" | "both", toMs: number, durationMs: number): { startMs: number; endMs: number } {
  const len = mark.endMs - mark.startMs;
  if (end === "both") {
    const start = Math.min(Math.max(0, toMs), Math.max(0, durationMs - len));
    return { startMs: start, endMs: start + len };
  }
  if (end === "start") {
    const start = Math.min(Math.max(0, toMs, mark.endMs - MAX_CUT_MS), mark.endMs - MIN_CUT_MS);
    return { startMs: Math.max(0, start), endMs: mark.endMs };
  }
  const stop = Math.max(Math.min(durationMs, toMs, mark.startMs + MAX_CUT_MS), mark.startMs + MIN_CUT_MS);
  return { startMs: mark.startMs, endMs: Math.min(durationMs, stop) };
}

/** "1:02", "1:02:05". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** "5.0 s". */
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The recorder formats each browser can write, best first: Chrome writes MP4, Firefox WebM. */
export const RECORD_TYPES = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"] as const;

/** A data: address back into bytes, without fetch (which a page's rules can refuse). */
export function blobFromDataUrl(data: string): Blob {
  const comma = data.indexOf(",");
  const type = /^data:([^;,]+)/.exec(data)?.[1] ?? "application/octet-stream";
  const bin = atob(data.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
