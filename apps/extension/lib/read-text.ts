import { type Capture, type Frame as ModelFrame, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import { toFrames } from "./frames";
import { type Frame, readingScale } from "./reading";

/**
 * Reads the words written on kept pictures, on this device, so search finds
 * a picture by them (Capture.pictureText). No AI, no key, nothing leaves the
 * browser. Runs where there is a DOM and Web Workers: the offscreen document
 * in Chrome, the background page in Firefox. Newest pictures first, one at a
 * time; imported, synced and older pictures catch up the same way.
 */
export interface ReadTextDeps {
  /** The words on these frames (lib/ocr.ts readWords). */
  read: (frames: readonly Frame[]) => Promise<string>;
  /** Which reader `read` is; pictures read by another one are read again. */
  reader: string;
  /** A file as frames to read; default: a still, or three frames of a GIF or video. */
  frames?: (file: Blob, capture: Capture) => Promise<Frame[]>;
  now?: () => Date;
}

/** Pictures this reader still has to read. Only files kept here: a link-only item is not fetched for this. */
export function unread(captures: readonly Capture[], reader: string): Capture[] {
  return captures
    .filter((c) => c.pictureText?.reader !== reader && c.media.stored === "file")
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** Reads up to `limit` pictures; returns how many it read (found words or not). */
export async function readMissingText(storage: StorageProvider, deps: ReadTextDeps, limit = 20): Promise<number> {
  const now = deps.now ?? (() => new Date());
  const toRead = deps.frames ?? framesToRead;
  const todo = unread(await storage.listCaptures(), deps.reader);
  let done = 0;
  for (const c of todo) {
    if (done >= limit) break;
    const file = await storage.getFile(c.contentHash);
    if (!file) continue; // Not here yet (a sync still bringing it): next time.
    let frames: Frame[] = [];
    try {
      frames = await toRead(file, c);
    } catch (error) {
      // A file that cannot be decoded counts as read, so it is not tried on every pass.
      console.warn("GonnaKeepThis: could not decode", c.id, "to read its words", error);
    }
    // A reader that fails stops the pass (thrown): nothing is marked read by a broken reader.
    const text = frames.length ? await deps.read(frames) : "";
    // Applied to the stored record: the person may have edited it meanwhile, or a better original replaced the file.
    await updateCapture(storage, c.id, (latest) =>
      latest.contentHash !== c.contentHash || latest.pictureText?.reader === deps.reader
        ? undefined
        : { ...latest, pictureText: { text, reader: deps.reader }, updatedAt: now().toISOString() },
    );
    done++;
  }
  return done;
}

/** The frames the AI would see (lib/frames.ts), decoded to pixels, small ones scaled up. */
export async function framesToRead(file: Blob, capture: Capture): Promise<Frame[]> {
  const frames: Frame[] = [];
  for (const frame of await toFrames(file, capture)) frames.push(await pixels(frame));
  return frames;
}

async function pixels(frame: ModelFrame): Promise<Frame> {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(frame.data), (ch) => ch.charCodeAt(0))], { type: frame.mimeType }));
  try {
    const k = readingScale(bitmap.width, bitmap.height);
    const width = Math.round(bitmap.width * k);
    const height = Math.round(bitmap.height * k);
    const g = new OffscreenCanvas(width, height).getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, width, height);
    const { data } = g.getImageData(0, 0, width, height);
    return { data, width, height };
  } finally {
    bitmap.close();
  }
}
