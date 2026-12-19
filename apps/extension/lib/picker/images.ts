import { bytesToBase64 } from "@gonnakeepthis/ai";
import type { FrameOptions } from "../frames";
import { drawStill as draw, makeThumbnail, stillSource } from "../stills";
import type { PickerImages } from "./backend";
import { gifToVideoAnywhere } from "./gif-video";

/** Stored thumbnails, made in the background after a save (see derive.ts). */
export interface ThumbnailCache {
  getThumbnail(contentHash: string): Promise<Blob | undefined>;
  /** Many in one read; when present, the thumbnails a reply needs are read together. */
  getThumbnails?(contentHashes: readonly string[]): Promise<Map<string, Blob>>;
}

/**
 * Collects the getThumbnail calls made in the same turn (a reply's forty
 * tiles) into one getThumbnails read: forty separate reads cost about
 * 100 ms in a worker that just woke, one costs a few.
 */
export function batchedThumbnails(cache: ThumbnailCache): (contentHash: string) => Promise<Blob | undefined> {
  if (!cache.getThumbnails) return (h) => cache.getThumbnail(h);
  let pending: Map<string, Array<(thumb: Blob | undefined) => void>> | undefined;
  const flush = async (batch: Map<string, Array<(thumb: Blob | undefined) => void>>) => {
    const found = await cache.getThumbnails!([...batch.keys()]).catch(() => new Map<string, Blob>());
    for (const [hash, waiting] of batch) for (const done of waiting) done(found.get(hash));
  };
  return (hash) =>
    new Promise((done) => {
      if (!pending) {
        const batch = (pending = new Map());
        queueMicrotask(() => {
          pending = undefined;
          void flush(batch);
        });
      }
      pending.set(hash, [...(pending.get(hash) ?? []), done]);
    });
}

/** Decoding for the picker in the background worker (Chrome) or page (Firefox). */
export function browserPickerImages(options: FrameOptions = {}, cache?: ThumbnailCache): PickerImages {
  const stored = cache ? batchedThumbnails(cache) : undefined;
  return {
    async thumbnail(capture, loadFile) {
      let thumb = await stored?.(capture.contentHash);
      if (!thumb) {
        const file = await loadFile();
        if (!file) return undefined;
        const source = await stillSource(file, capture, options);
        if (!source) return undefined;
        thumb = await makeThumbnail(source);
      }
      return `data:${thumb.type};base64,${bytesToBase64(new Uint8Array(await thumb.arrayBuffer()))}`;
    },
    toVideo: gifToVideoAnywhere,
    async toPng(file, capture) {
      const source = await stillSource(file, capture, options);
      if (!source) throw new Error("This video could not be decoded into a still.");
      return draw(source, undefined, "image/png");
    },
  };
}
