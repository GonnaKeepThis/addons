import { parsePermalink } from "@gonnakeepthis/adapter-reddit";
import { type Capture, type StorageProvider, updateCapture } from "@gonnakeepthis/core";
import { withNsfw } from "@gonnakeepthis/library";

/** This browser's library was gone through once for marks comments took from their posts. */
export const NSFW_INHERITED_KEY = "gonnakeepthis:nsfw-inherited-cleared";

/**
 * A Reddit comment's picture that carries its post's NSFW mark. Until the
 * mark could be set by hand, the only way a comment's picture got one was
 * from the post above it, which says nothing about the picture.
 */
export const inheritedNsfw = (c: Pick<Capture, "source">): boolean =>
  c.source.nsfw && c.source.site === "reddit" && !!parsePermalink(c.source.permalink)?.commentId;

/**
 * When the mark could first be set by hand. A source written after it may carry a mark the person set on
 * another, already updated browser (that browser's own pass cleared the inherited ones before then), so
 * a browser that updates later leaves it alone instead of undoing it everywhere.
 */
export const NSFW_BY_HAND_SINCE = "2026-12-17T22:00:00.000Z";

/** A source never edited since the keep carries no stamp of its own: then the keep is when it was written. */
const clearable = (c: Capture): boolean => inheritedNsfw(c) && (c.clock?.source ?? c.createdAt) < NSFW_BY_HAND_SINCE;

interface Flags {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/**
 * Once per browser: takes the mark off the comment pictures that inherited
 * it. Runs once, so a mark the person sets afterwards stays. Returns how many
 * were unmarked, or undefined when the pass had already run.
 */
export async function clearInheritedNsfw(storage: StorageProvider, flags: Flags): Promise<number | undefined> {
  if ((await flags.get(NSFW_INHERITED_KEY))[NSFW_INHERITED_KEY]) return undefined;
  let cleared = 0;
  for (const c of await storage.listCaptures()) {
    if (!clearable(c)) continue;
    await updateCapture(storage, c.id, (now) => (clearable(now) ? withNsfw(now, false) : now));
    cleared++;
  }
  await flags.set({ [NSFW_INHERITED_KEY]: true });
  return cleared;
}
