import type { Capture } from "@gonnakeepthis/core";
import { type AroundId, pageKeys } from "@gonnakeepthis/library";
import { placeLabel } from "./site-labels";

/**
 * What the groups around a picture are called, as doors and as headings, in
 * the library and the pickers alike. Pure, so the worker can use it.
 */
export function aroundWords(id: AroundId, anchor: Capture, noun = pageNounOf(anchor)): { title: string; hint: string } {
  switch (id) {
    case "like":
      return { title: "Like this", hint: "The same picture, kept as another file." };
    case "page":
      return { title: `From the same ${noun}`, hint: "Kept from the same post or page, or cut from the same video." };
    case "place":
      return { title: `From ${placeLabel(anchor.source)}`, hint: "The same community or site." };
    case "tags":
      return { title: "Shares a tag", hint: "The ones sharing most tags first." };
    default:
      return { title: "Everything else", hint: "In the order you chose." };
  }
}

/** What a page key names: a post, a page, a file, or the video something was cut from. */
export function pageNoun(key: string): string {
  if (key.startsWith("item:") || key.startsWith("youtube:")) return "video";
  if (key.startsWith("file:")) return "file";
  if (key.startsWith("reddit:") || key.startsWith("x:")) return "post";
  return "page";
}

/** The noun for the page a picture came from. */
export function pageNounOf(c: Capture): string {
  const key = pageKeys(c).find((k) => !k.startsWith("item:") || c.made) ?? "";
  return key ? pageNoun(key) : "post";
}
