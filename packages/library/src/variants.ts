import { type Capture, VARIANT_THRESHOLD } from "@gonnakeepthis/core";

function popcount32(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Groups captures that are the same picture in different files (reposts,
 * recompressions, resizes) by perceptual-hash distance. Variants are kept,
 * not merged: a cropped or captioned version is often the one you want.
 *
 * Returns capture id -> ids of its other variants, only for captures that
 * have any. Compares every pair, on 64-bit hashes held as two 32-bit words:
 * about 12 million comparisons for 5,000 items, which takes tens of
 * milliseconds. Hashes that are not 16 hex digits are ignored.
 */
/** Words of the text on the picture, when something has read it (AI, or the site's alt text). */
function pictureWords(c: Capture): Set<string> | undefined {
  const text = c.ai?.imageText ?? c.context?.mediaText;
  if (!text?.trim()) return undefined;
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length ? new Set(words) : undefined;
}

/**
 * False when both pictures have known text and it differs: the same meme
 * template with another caption is another meme, however alike the pixels.
 */
export function sameWords(a: Capture, b: Capture): boolean {
  const x = pictureWords(a);
  const y = pictureWords(b);
  if (!x || !y) return true;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared) >= 0.5;
}

export function variantGroups(captures: readonly Capture[], threshold = VARIANT_THRESHOLD): Map<string, string[]> {
  const hashed = captures.filter(
    (c): c is Capture & { perceptualHash: string } => !!c.perceptualHash && /^[0-9a-f]{16}$/i.test(c.perceptualHash),
  );
  const hi = new Uint32Array(hashed.length);
  const lo = new Uint32Array(hashed.length);
  hashed.forEach((c, i) => {
    hi[i] = Number.parseInt(c.perceptualHash.slice(0, 8), 16);
    lo[i] = Number.parseInt(c.perceptualHash.slice(8), 16);
  });
  const parent = new Map<string, string>(hashed.map((c) => [c.id, c.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (let i = 0; i < hashed.length; i++) {
    for (let j = i + 1; j < hashed.length; j++) {
      if (popcount32(hi[i]! ^ hi[j]!) + popcount32(lo[i]! ^ lo[j]!) <= threshold && sameWords(hashed[i]!, hashed[j]!)) {
        parent.set(find(hashed[i]!.id), find(hashed[j]!.id));
      }
    }
  }
  const groups = new Map<string, string[]>();
  for (const c of hashed) {
    const root = find(c.id);
    const members = groups.get(root);
    if (members) members.push(c.id);
    else groups.set(root, [c.id]);
  }
  const out = new Map<string, string[]>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    for (const id of members) out.set(id, members.filter((m) => m !== id));
  }
  return out;
}

/**
 * The variant group of one capture, the same group variantGroups would
 * give it, found by walking out from it: each step is one pass over the
 * library, so opening an item costs O(n * group size) instead of grouping
 * every pair up front. This is what the library page uses.
 */
export function variantsOf(capture: Capture, captures: readonly Capture[], threshold = VARIANT_THRESHOLD): Capture[] {
  const words = (c: Capture) =>
    c.perceptualHash && /^[0-9a-f]{16}$/i.test(c.perceptualHash)
      ? [Number.parseInt(c.perceptualHash.slice(0, 8), 16), Number.parseInt(c.perceptualHash.slice(8), 16)]
      : undefined;
  const start = words(capture);
  if (!start) return [];
  const hashed = captures.flatMap((c) => {
    const w = words(c);
    return w ? [{ c, hi: w[0]!, lo: w[1]! }] : [];
  });
  const seen = new Set<string>([capture.id]);
  const frontier = [{ c: capture, hi: start[0]!, lo: start[1]! }];
  const out: Capture[] = [];
  while (frontier.length) {
    const { c, hi, lo } = frontier.pop()!;
    for (const h of hashed) {
      if (seen.has(h.c.id) || popcount32(hi ^ h.hi) + popcount32(lo ^ h.lo) > threshold || !sameWords(c, h.c)) continue;
      seen.add(h.c.id);
      out.push(h.c);
      frontier.push(h);
    }
  }
  return out;
}
