import type { Capture } from "@gonnakeepthis/core";

/**
 * Versions of one picture: a kept picture and what was made from it (words
 * added, a crop, an AI edit, an edit of an edit). They are one reaction in
 * several forms, so grids show them as one tile. Nothing is stored for
 * this: it is read off the link every made picture already carries
 * (`made.fromId`, `edited.fromIds`), on each device.
 *
 * Not versions: a GIF, a clip or a frame cut out of something that moves
 * (another moment is another reaction; the door on the source leads to
 * them), and a picture an AI made from several pictures (it has no one
 * original).
 */

const moves = (c: Pick<Capture, "media">) => c.media.animated || c.media.mimeType.startsWith("video/");

/** The library picture `c` is a version of, if it is one. `get` finds a picture by id (the original may be gone). */
export function versionOf(c: Capture, get: (id: string) => Capture | undefined): string | undefined {
  if (c.edited) return c.edited.fromIds.length === 1 ? c.edited.fromIds[0] : undefined;
  const from = c.made?.fromId;
  if (!c.made || !from) return undefined;
  const { recipe } = c.made;
  const source = get(from);
  // The original is gone: a still can only be taken for an edit of a still.
  if (!source) return recipe.format === "image" ? from : undefined;
  if (!moves(source)) return from;
  // From something that moves: a frame is a moment of it, and so is a part of its length. All of it, changed, is a version.
  if (recipe.format === "image") return undefined;
  const whole = recipe.startMs <= 0 && (!source.media.durationMs || recipe.endMs >= source.media.durationMs - 50);
  return whole ? from : undefined;
}

/** For every picture, the id its versions gather under: the first picture of its line (which may be gone), itself when it stands alone. */
export function versionRoots(all: readonly Capture[]): Map<string, string> {
  const byId = new Map(all.map((c) => [c.id, c]));
  const get = (id: string) => byId.get(id);
  const roots = new Map<string, string>();
  for (const c of all) {
    let id = c.id;
    const seen = new Set<string>([id]);
    for (let at: Capture | undefined = c; at; ) {
      const known = roots.get(at.id);
      if (known && at !== c) {
        id = known;
        break;
      }
      const from = versionOf(at, get);
      if (!from || seen.has(from)) break;
      seen.add(from);
      id = from;
      at = get(from);
    }
    roots.set(c.id, id);
  }
  return roots;
}

/** The original first, then in the order they were made. */
export function inVersionOrder(versions: readonly Capture[], root: string): Capture[] {
  return [...versions].sort((a, b) => Number(b.id === root) - Number(a.id === root) || a.createdAt.localeCompare(b.createdAt));
}

/** The one a tile shows: the version used last, else the newest. */
export function topVersion(versions: readonly Capture[]): Capture {
  let best = versions[0]!;
  for (const c of versions) {
    const [a, b] = [c.usage.lastUsedAt ?? "", best.usage.lastUsedAt ?? ""];
    if (a > b || (a === b && c.createdAt > best.createdAt)) best = c;
  }
  return best;
}

export interface VersionTiles {
  /** One picture per line of versions, where the first of them stood in `list`. */
  tiles: Capture[];
  /** For a tile that stands for several: all of them in `list`, the original first. Keyed by the tile's id. */
  versions: Map<string, Capture[]>;
}

/**
 * Folds `list` into one tile per picture. `ranked`: the list is in order of
 * how well each matches (a typed search), so the first of a line is the one
 * to show; otherwise the top version is.
 */
export function versionTiles(list: readonly Capture[], roots: ReadonlyMap<string, string>, ranked = false): VersionTiles {
  const groups = new Map<string, Capture[]>();
  for (const c of list) {
    const root = roots.get(c.id) ?? c.id;
    const group = groups.get(root);
    if (group) group.push(c);
    else groups.set(root, [c]);
  }
  const tiles: Capture[] = [];
  const versions = new Map<string, Capture[]>();
  for (const [root, group] of groups) {
    const tile = group.length === 1 || ranked ? group[0]! : topVersion(group);
    tiles.push(tile);
    if (group.length > 1) versions.set(tile.id, inVersionOrder(group, root));
  }
  return { tiles, versions };
}

/** What a version is, in two words, for the strip under a picture. */
export function versionWord(c: Capture, root: string): string {
  if (c.id === root) return "original";
  if (c.edited) return "AI edit";
  const r = c.made?.recipe;
  if (!r) return "version";
  if (r.captions.length || r.erase?.length) return "words added";
  if (r.stickers.length) return "sticker added";
  if (r.areas?.length) return "part hidden";
  if (r.crop || r.cropKeys?.length) return "cropped";
  return "edit";
}

/**
 * Folds a grid's sections into one tile per picture: a tile stands in the
 * section where the first of its versions stood. Sections left empty go.
 */
export function versionSections<S extends { items: Capture[] }>(sections: readonly S[], roots: ReadonlyMap<string, string>, ranked = false): { sections: S[]; versions: Map<string, Capture[]> } {
  const { tiles, versions } = versionTiles(
    sections.flatMap((s) => s.items),
    roots,
    ranked,
  );
  const seen = new Set<string>();
  let next = 0;
  const folded = sections
    .map((s) => ({
      ...s,
      items: s.items.flatMap((c) => {
        const root = roots.get(c.id) ?? c.id;
        if (seen.has(root)) return [];
        seen.add(root);
        return [tiles[next++]!];
      }),
    }))
    .filter((s) => s.items.length);
  return { sections: folded, versions };
}
