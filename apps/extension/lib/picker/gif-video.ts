import { bytesToBase64 } from "@gonnakeepthis/ai";
import { gifToVideo } from "@gonnakeepthis/gifmaker";
import { ensureOffscreen } from "../enrich";
import type { GifVideoRequest, GifVideoResponse } from "../messages";
import { base64ToBlob } from "../stills";

/**
 * A GIF as a short muted MP4, made on this device. Where there is a
 * VideoEncoder (the Firefox background page, the offscreen document) it is
 * made right here; Chrome's service worker has none and asks the offscreen
 * document.
 */
export async function gifToVideoAnywhere(gif: Blob): Promise<Blob> {
  if (typeof VideoEncoder !== "undefined" && typeof OffscreenCanvas !== "undefined") return gifToVideo(await gif.arrayBuffer());
  if (!(await ensureOffscreen())) throw new Error("This device cannot make video files.");
  const request: GifVideoRequest = { type: "gonnakeepthis/gif-video", data: bytesToBase64(new Uint8Array(await gif.arrayBuffer())) };
  const answer = (await browser.runtime.sendMessage(request)) as GifVideoResponse | undefined;
  if (!answer?.ok) throw new Error(answer?.error ?? "The video could not be made.");
  return base64ToBlob(answer.data, "video/mp4");
}

/** The offscreen document's side. */
export async function gifVideoHere(data: string): Promise<GifVideoResponse> {
  try {
    const video = await gifToVideo(await base64ToBlob(data, "image/gif").arrayBuffer());
    return { ok: true, data: bytesToBase64(new Uint8Array(await video.arrayBuffer())) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
