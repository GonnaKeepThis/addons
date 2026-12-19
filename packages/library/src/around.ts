import type { Capture } from "@gonnakeepthis/core";
import { allTags } from "./edit";
import { pageKeys } from "./pages";
import { variantsOf } from "./variants";
import { versionRoots } from "./versions";

/**
 * "Around this": everything else in the library, in order of how close it is
 * to one picture. Each other picture lands in the first group it fits:
 *
 *   like    the same picture in another file (look-alikes, perceptual hash)
 *   page    kept from the same post or page, or cut from the same video
 *   place   from the same community (r/SipsTea) or site
 *   tags    shares a tag, most shared first
 *   rest    everything else, in the order given
 *
 * The picture itself leads the first group. Pure and linear in the library's
 * size, apart from the look-alike walk, which only follows near hashes.
 */
export type AroundId = "like" | "page" | "place" | "tags" | "rest";

export interface AroundSection {
  id: AroundId;
  items: Capture[];
}

/** Where a picture came from, as the "place" group sees it: a community, else a site (never "import"). */
export function placeKey(c: Pick<Capture, "source">): string | undefined {
  const { site, community } = c.source;
  if (community) return `${site}:${community.toLowerCase()}`;
  return site === "import" ? undefined : site;
}

/**
 * The groups around `anchor`, over `list` (the pictures shown now, in their
 * order) with `all` the whole library for look-alikes. Empty groups are left out.
 */
export function aroundSections(anchor: Capture, list: readonly Capture[], all: readonly Capture[] = list): AroundSection[] {
  const like = new Set(variantsOf(anchor, all).map((c) => c.id));
  const pages = new Set(pageKeys(anchor));
  const place = placeKey(anchor);
  const tags = new Set(allTags(anchor));
  const groups: Record<AroundId, Capture[]> = { like: [], page: [], place: [], tags: [], rest: [] };
  const shared = new Map<string, number>();
  for (const c of list) {
    if (c.id === anchor.id) continue;
    if (like.has(c.id)) groups.like.push(c);
    else if (pageKeys(c).some((k) => pages.has(k))) groups.page.push(c);
    else if (place && placeKey(c) === place) groups.place.push(c);
    else {
      const n = allTags(c).filter((t) => tags.has(t)).length;
      if (n) {
        shared.set(c.id, n);
        groups.tags.push(c);
      } else groups.rest.push(c);
    }
  }
  groups.page.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  groups.tags.sort((a, b) => (shared.get(b.id) ?? 0) - (shared.get(a.id) ?? 0));
  const order: AroundId[] = ["like", "page", "place", "tags", "rest"];
  const sections = order.map((id) => ({ id, items: groups[id] })).filter((s) => s.items.length);
  // The picture itself leads, so the view always starts from what it is around.
  if (list.some((c) => c.id === anchor.id)) {
    if (sections[0]) sections[0].items.unshift(anchor);
    else sections.push({ id: "rest", items: [anchor] });
  }
  return sections;
}

/** How many pictures each door around `anchor` leads to, over the whole library. */
export function aroundCounts(anchor: Capture, all: readonly Capture[]): Record<Exclude<AroundId, "rest">, number> {
  const counts = { like: 0, page: 0, place: 0, tags: 0 };
  // Its own versions (what was made from it, what it was made from) are the picture itself, not something around it.
  const roots = versionRoots(all);
  const own = roots.get(anchor.id);
  for (const s of aroundSections(anchor, all, all)) if (s.id !== "rest") counts[s.id] = s.items.filter((c) => roots.get(c.id) !== own).length;
  return counts;
}
