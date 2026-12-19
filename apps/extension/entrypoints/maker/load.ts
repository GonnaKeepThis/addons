import type { Capture, CaptureContext, CaptureSource, MadeRecipe } from "@gonnakeepthis/core";
import { fetchForMaker, type MakerInput } from "../../lib/maker-fetch";
import { pacedRedditFetch } from "../../lib/reddit-pace-page";
import { fileForUse } from "../library/use-file";
import { shelfStorage } from "../library/shelf";
import { takeClip } from "../../lib/clip-handoff";
import { takeSource } from "../../lib/video-take";

/** What the editor opens on. */
export interface Opened extends MakerInput {
  /** The library item the video is, when it is one. */
  from?: Capture;
  /** "Edit again": the made GIF being reworked, and its recipe. */
  editing?: Capture;
  recipe?: MadeRecipe;
  /** Where the user had paused, to pick the first few seconds around it. */
  atMs?: number;
  /** A bit already marked on the page: the editor starts with all of it. */
  wholeClip?: boolean;
}

export type Loaded = { ok: true; opened: Opened } | { ok: false; error: string; needsAccess?: string; retry?: () => Promise<Loaded> };

export const titleOf = (c: Pick<Capture, "context" | "source">) =>
  c.context.postTitle ?? c.context.mediaText ?? c.context.caption?.slice(0, 80) ?? c.source.community ?? "Untitled";

async function fromCapture(capture: Capture): Promise<Loaded> {
  const got = await fileForUse(capture);
  if ("error" in got) return { ok: false, error: got.error };
  return { ok: true, opened: { file: got.file, source: capture.source, context: capture.context, from: capture, title: titleOf(capture) } };
}

/** Reads ?id= (a library item), ?edit= (a made GIF), ?clip= (a bit recorded from a playing video), or ?url=&page= (a video on the web). */
export async function loadFromParams(params: URLSearchParams): Promise<Loaded | undefined> {
  const storage = shelfStorage();
  const at = Number(params.get("at"));
  const atMs = Number.isFinite(at) && at > 0 ? at : undefined;
  const edit = params.get("edit");
  if (edit) {
    const made = await storage.getCapture(edit);
    if (!made?.made) return { ok: false, error: "That GIF is no longer in your library." };
    const original = made.made.fromId ? await storage.getCapture(made.made.fromId) : undefined;
    if (!original) return { ok: false, error: "What this was made from is no longer in your library, so it cannot be opened again." };
    const loaded = await fromCapture(original);
    if (!loaded.ok) return loaded;
    return { ok: true, opened: { ...loaded.opened, editing: made, recipe: made.made.recipe } };
  }
  const id = params.get("id");
  if (id) {
    const capture = await storage.getCapture(id);
    if (!capture) return { ok: false, error: "That item is no longer in your library." };
    const loaded = await fromCapture(capture);
    return loaded.ok ? { ok: true, opened: { ...loaded.opened, ...(atMs !== undefined ? { atMs } : {}) } } : loaded;
  }
  if (params.get("unsupported") === "stream") {
    const page = params.get("page");
    const host = page ? new URL(page).hostname.replace(/^www\./, "") : "This site";
    return {
      ok: false,
      error: `${host} streams its videos in small pieces, so there is no file to cut from here. Use the GIF button on the player itself, or \"Cut from this video\" in the toolbar button while it plays.`,
    };
  }
  const clip = params.get("clip");
  if (clip) {
    const handed = await takeClip(clip).catch(() => undefined);
    if (!handed) return { ok: false, error: "That bit of video is gone (it is kept for an hour). Cut it again from the video." };
    // The source is the video at the second the bit starts; the file is only the bit.
    const { source, context } = takeSource(handed, handed.startMs);
    const ext = handed.blob.type.includes("webm") ? "webm" : "mp4";
    const file = new File([handed.blob], `cut.${ext}`, { type: handed.blob.type });
    return { ok: true, opened: { file, source, context, title: handed.title ?? new URL(handed.page).hostname, wholeClip: true } };
  }
  const url = params.get("url");
  if (url) return loadUrl(url, params.get("page") ?? undefined, atMs);
  return undefined;
}

/** A pasted or right-clicked address. When the site needs the user's OK first, `retry` asks for it (call it from a click). */
export async function loadUrl(url: string, page?: string, atMs?: number): Promise<Loaded> {
  const got = await fetchForMaker(url, page, pacedRedditFetch());
  if (got.ok) return { ok: true, opened: { ...got.input, ...(atMs !== undefined ? { atMs } : {}) } };
  if (!got.needsAccess) return { ok: false, error: got.error };
  const origin = got.needsAccess;
  return {
    ok: false,
    error: `${new URL(url).hostname} needs your OK before the extension can download its videos.`,
    needsAccess: origin,
    retry: async () => {
      const granted = await browser.permissions.request({ origins: [origin] }).catch(() => false);
      return granted ? loadUrl(url, page, atMs) : { ok: false, error: "Without access to that site the video cannot be downloaded." };
    },
  };
}

/** A file from the user's disk. */
export function fromFile(file: File): Opened {
  const path = file.name || "video";
  const source: CaptureSource = { site: "import", permalink: `file:///${encodeURIComponent(path)}`, originalMediaUrl: `file:///${encodeURIComponent(path)}`, nsfw: false };
  const words = path.replace(/\.[a-z0-9]+$/i, "").replace(/[_\-.]+/g, " ").trim();
  const context: CaptureContext = { replies: [], ...(words ? { mediaText: words } : {}) };
  return { file, source, context, title: path };
}
