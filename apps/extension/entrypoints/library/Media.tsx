import { type Capture, loadMedia } from "@gonnakeepthis/core";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isMoving, LiveCache, prefersReducedMotion } from "../../lib/live-media";
import { shelfStorage } from "./shelf";
import { useStoredUrl } from "./useFile";
import { openOnPurpose } from "../../ui/video-sound";

export const altOf = (capture: Capture) => capture.ai?.description ?? capture.context.postTitle ?? "kept reaction";

/** A video opened on purpose (the big view): its controls, and its sound unless the person muted the last one. */
function OpenVideo({ url, alt }: { url: string; alt: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => (ref.current ? openOnPurpose(ref.current) : undefined), [url]);
  return <video ref={ref} src={url} aria-label={alt} />;
}

function MediaAt({ url, capture, controls = false }: { url: string; capture: Capture; controls?: boolean }) {
  const alt = altOf(capture);
  if (capture.media.mimeType.startsWith("video/")) {
    if (controls) return <OpenVideo url={url} alt={alt} />;
    return <video src={url} autoPlay loop muted playsInline aria-label={alt} />;
  }
  return <img src={url} alt={alt} loading="lazy" decoding="async" />;
}

export function Media({ capture, controls = false, fallback }: { capture: Capture; controls?: boolean; fallback?: ReactNode }) {
  const { url } = useStoredUrl(capture.contentHash);
  if (!url) return fallback ?? <div className="media-placeholder" />;
  return <MediaAt url={url} capture={capture} controls={controls} />;
}

const REDUCE = "(prefers-reduced-motion: reduce)";
const subscribeMotion = (onChange: () => void) => {
  const query = window.matchMedia?.(REDUCE);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};
/** Follows the system "reduce motion" setting live. */
export const useReducedMotion = () => useSyncExternalStore(subscribeMotion, () => prefersReducedMotion(window));

/**
 * Originals of link-only items, fetched from where they were posted while
 * one is hovered. Never kept in the library (hovering is not using), and a
 * source that fails is asked once per page; a 404 marks the item gone, which
 * the detail view then says.
 */
const linkOriginals = new LiveCache<string>(
  async (id) => {
    const storage = shelfStorage();
    const capture = await storage.getCapture(id);
    if (!capture) return undefined;
    const loaded = await loadMedia(storage, capture, { keep: false });
    return loaded.ok && loaded.verified ? URL.createObjectURL(loaded.file) : undefined;
  },
  (url) => URL.revokeObjectURL(url),
  6,
);

/** Waits this long on a link-only item before downloading it, so sweeping the pointer across the grid fetches nothing. */
const LINK_INTENT_MS = 250;

/** The playable original of a link-only item while `on`, else undefined. */
function useLinkOriginal(capture: Capture, on: boolean): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);
  const gone = !!capture.media.sourceGoneAt;
  useEffect(() => {
    if (!on || gone) return;
    const cached = linkOriginals.peek(capture.id);
    if (cached) {
      setUrl(cached);
      return () => setUrl(undefined);
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void linkOriginals.get(capture.id).then((u) => !cancelled && setUrl(u));
    }, LINK_INTENT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setUrl(undefined);
    };
  }, [capture.id, on, gone]);
  return on ? url : undefined;
}

/**
 * A grid cell: the small stored still, and the original only while the
 * pointer or keyboard focus is on an animated item. Thousands of cells never
 * decode thousands of full-size GIFs. The still stays up until the original
 * is there, and stays for good when reduced motion is on or a link-only
 * item's source is gone. Items whose thumbnail is not made yet show the
 * original.
 */
export function Thumb({ capture, live }: { capture: Capture; live: boolean }) {
  const { url, ready } = useStoredUrl(capture.contentHash, "thumb");
  const reduced = useReducedMotion();
  const play = live && isMoving(capture.media) && !reduced;
  const link = capture.media.stored === "link";
  const original = useLinkOriginal(capture, play && link);
  if (!ready) return <div className="media-placeholder" />;
  const still = url ? <img src={url} alt={altOf(capture)} decoding="async" /> : undefined;
  // No thumbnail yet: the original is all there is.
  if (!still) return link ? (original ? <MediaAt url={original} capture={capture} /> : <div className="media-placeholder" />) : <Media capture={capture} />;
  if (!play) return still;
  return (
    <span className="live-wrap">
      {still}
      {link ? original && <LiveLayer url={original} capture={capture} /> : <StoredLive capture={capture} />}
    </span>
  );
}

function StoredLive({ capture }: { capture: Capture }) {
  const { url } = useStoredUrl(capture.contentHash);
  return url ? <LiveLayer url={url} capture={capture} /> : null;
}

/**
 * The animation laid over the still, shown only once its first frame is
 * ready. Swapping the still's src instead left a moment with no picture, and
 * Firefox paints the alt text (the description) in that moment.
 */
function LiveLayer({ url, capture }: { url: string; capture: Capture }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [url]);
  const className = shown ? "live-layer on" : "live-layer";
  if (capture.media.mimeType.startsWith("video/"))
    return <video className={className} src={url} autoPlay loop muted playsInline aria-hidden="true" onLoadedData={() => setShown(true)} />;
  return <img className={className} src={url} alt="" aria-hidden="true" decoding="async" onLoad={() => setShown(true)} />;
}
