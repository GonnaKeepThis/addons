import { shelfAddress } from "../library/shelf";

/** The GIF maker's address for a source, keeping the shelf the page shows (entrypoints/library/shelf.ts). */
export function makerHref(params: Record<string, string | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, v);
  const shelf = shelfAddress(location.search).id;
  if (shelf && !q.has("shelf")) q.set("shelf", shelf);
  const s = q.toString();
  return `maker.html${s ? `?${s}` : ""}`;
}

/** Whether the editor opens an item as a still picture (text, stickers, crop; no timeline). */
export const canEditStill = (media: { mimeType: string; animated: boolean }) => media.mimeType.startsWith("image/") && !media.animated;

/** Whether the maker can cut from an item: videos and animated GIFs. */
export const canMakeFrom = (media: { mimeType: string; animated: boolean }) => media.mimeType.startsWith("video/") || (media.mimeType === "image/gif" && media.animated);
