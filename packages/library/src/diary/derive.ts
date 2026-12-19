/**
 * Derived values the diary records instead of raw text or ids.
 */
import { type Capture, hammingDistance } from "@gonnakeepthis/core";
import { readSituation } from "../suggest/situations";
import { type MatchField, mediaKind, type SnapshotEvent } from "./events";
import { SEED_TEMPLATE_HASHES } from "./templates";
import type { z } from "zod";

const DAY = 864e5;
/** Within this many bits a picture is the template (VARIANT_THRESHOLD). */
export const TEMPLATE_NEAR = 10;
/** The closest the first coverage run got (13 bits); counted to see near misses. */
export const TEMPLATE_CLOSE = 13;

const isHash = (h: string | undefined): h is string => !!h && /^[0-9a-f]{16}$/i.test(h);

/** Bits to the nearest seed template, or undefined for an item without a picture hash. */
export function templateDistance(perceptualHash: string | undefined): number | undefined {
  if (!isHash(perceptualHash)) return undefined;
  const h = perceptualHash.toLowerCase();
  let best = 64;
  for (const [, , hashes] of SEED_TEMPLATE_HASHES) for (const t of hashes) best = Math.min(best, hammingDistance(h, t));
  return best;
}

/** The comment's strongest situation, if it reads as one. Only the situation's name is kept. */
export function situationOf(replyTo: string | undefined): string | undefined {
  if (!replyTo) return undefined;
  let top: string | undefined;
  let best = 0;
  for (const [s, v] of readSituation(replyTo)) if (v > best) [top, best] = [s, v];
  return top;
}

const tokens = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1);

/**
 * Which of the item's fields hold the search words (a prefix counts, as in
 * the search itself). Says whether things are found by your tags, the AI's,
 * the thread they came from, or titles, without keeping the words.
 */
export function matchedFields(capture: Capture, search: string): MatchField[] {
  const words = tokens(search);
  if (!words.length) return [];
  const fields: Array<[MatchField, string]> = [
    ["user-tag", capture.user.tags.join(" ")],
    ["ai", [...(capture.ai?.tags ?? []), ...(capture.ai?.intents ?? []), capture.ai?.description, capture.ai?.imageText, capture.ai?.meme?.name].filter(Boolean).join(" ")],
    ["title", [capture.context.postTitle, ...capture.sightings.map((s) => s.context.postTitle)].filter(Boolean).join(" ")],
    [
      "context",
      [capture.context.caption, capture.context.mediaText, capture.context.parentText, ...capture.context.replies, ...capture.sightings.flatMap((s) => [s.context.parentText, ...s.context.replies])]
        .filter(Boolean)
        .join(" "),
    ],
    ["notes", capture.user.notes ?? ""],
    ["place", [capture.source.community, capture.source.author, capture.source.site].filter(Boolean).join(" ")],
  ];
  const out: MatchField[] = [];
  for (const [name, text] of fields) {
    const have = tokens(text);
    if (words.some((w) => have.some((t) => t.startsWith(w)))) out.push(name);
  }
  return out;
}

/** What the diary says about the item that was used. */
export function itemSummary(capture: Capture, now: Date) {
  const template = templateDistance(capture.perceptualHash);
  return {
    ageDays: Math.max(0, Math.floor((now.getTime() - Date.parse(capture.createdAt)) / DAY)),
    uses: capture.usage.count,
    media: mediaKind(capture.media),
    site: capture.source.site.slice(0, 80),
    tagged: capture.user.tags.length > 0,
    ai: !!capture.ai,
    favourite: capture.user.favourite,
    ...(template === undefined ? {} : { template }),
  };
}

/** The library's shape today. */
export function librarySnapshot(captures: readonly Capture[], now: Date): z.input<typeof SnapshotEvent> {
  const s = {
    at: now.toISOString(),
    kind: "snapshot" as const,
    items: captures.length,
    stills: 0,
    gifs: 0,
    videos: 0,
    tagged: 0,
    ai: 0,
    favourites: 0,
    used: 0,
    linkOnly: 0,
    fromComments: 0,
    sites: {} as Record<string, number>,
    hashed: 0,
    templateNear: 0,
    templateClose: 0,
  };
  for (const c of captures) {
    const kind = mediaKind(c.media);
    if (kind === "still") s.stills++;
    else if (kind === "gif") s.gifs++;
    else s.videos++;
    if (c.user.tags.length) s.tagged++;
    if (c.ai) s.ai++;
    if (c.user.favourite) s.favourites++;
    if (c.usage.count > 0) s.used++;
    if (c.media.stored === "link") s.linkOnly++;
    if (c.context.parentText) s.fromComments++;
    s.sites[c.source.site] = (s.sites[c.source.site] ?? 0) + 1;
    const d = templateDistance(c.perceptualHash);
    if (d !== undefined) {
      s.hashed++;
      if (d <= TEMPLATE_NEAR) s.templateNear++;
      if (d <= TEMPLATE_CLOSE) s.templateClose++;
    }
  }
  return s;
}
