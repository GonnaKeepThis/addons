import type { MediaCandidate, ResolvedCandidate } from "@gonnakeepthis/core";
import { readThread, threadUrl, type ThreadResponse } from "./api";
import { contextFromDom, gifId, imageParts, locate, originalFromDom, postUrl } from "./dom";

export interface ResolveDeps {
  fetch: typeof fetch;
  pageUrl: string;
}

/**
 * Resolves a candidate to its original and context. The page alone gives a
 * usable save (full-size image, or the GIF's WebM); the public thread API
 * then adds the real GIF, the thread around the post, and content labels.
 * The API is read without cookies: nothing about the user is sent.
 */
export async function resolveCandidate(candidate: MediaCandidate, deps: ResolveDeps): Promise<ResolvedCandidate> {
  const where = locate(candidate.element, deps.pageUrl);
  const dom = contextFromDom(candidate.element);
  const permalink = where ? postUrl(where) : deps.pageUrl;
  const base: ResolvedCandidate = {
    source: {
      site: "bluesky",
      permalink,
      originalMediaUrl: originalFromDom(candidate),
      nsfw: false,
      ...(dom.author ? { author: dom.author } : {}),
    },
    context: dom.context,
  };
  if (!where) return base;

  let response: ThreadResponse;
  try {
    const r = await deps.fetch(threadUrl(where.handle, where.rkey), { credentials: "omit" });
    if (!r.ok) return base;
    response = (await r.json()) as ThreadResponse;
  } catch {
    return base;
  }
  const reading = readThread(response);
  if (!reading) return base;

  const key = imageParts(candidate.url)?.cid ?? gifId(candidate.url);
  const media = reading.media.find((m) => m.key === key) ?? (reading.media.length === 1 ? reading.media[0] : undefined);
  const mediaText = media?.label ?? dom.context.mediaText;
  return {
    source: {
      site: "bluesky",
      permalink: postUrl({ handle: reading.post.author.handle, rkey: where.rkey }),
      originalMediaUrl: media?.url ?? base.source.originalMediaUrl,
      nsfw: reading.nsfw,
      author: reading.post.author.handle,
    },
    context: { ...reading.context, ...(mediaText ? { mediaText } : {}) },
  };
}
