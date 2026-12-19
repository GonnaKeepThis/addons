import { saveDraft, updateCapture } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { withNsfw } from "@gonnakeepthis/library";
import { describe, expect, it } from "vitest";
import { clearInheritedNsfw, NSFW_INHERITED_KEY } from "./nsfw-inherited";

const POST = "https://www.reddit.com/r/BeAmazed/comments/p1/look_at_this/";
const COMMENT = `${POST}c1/`;
/** Kept before the mark could be set by hand. */
const KEPT = new Date("2026-12-01T10:00:00.000Z");

function flags() {
  const kept: Record<string, unknown> = {};
  return { kept, get: async (key: string) => ({ [key]: kept[key] }), set: async (items: Record<string, unknown>) => void Object.assign(kept, items) };
}

async function library() {
  const storage = new MemoryStorage();
  const keep = async (byte: number, source: { site: string; permalink: string; nsfw: boolean }) =>
    (await saveDraft({ file: new Blob([new Uint8Array([byte])], { type: "image/png" }), source: { ...source, originalMediaUrl: `https://media.example/${byte}` }, context: { replies: [] } }, storage, { now: () => KEPT })).capture.id;
  return {
    storage,
    comment: await keep(1, { site: "reddit", permalink: COMMENT, nsfw: true }),
    post: await keep(2, { site: "reddit", permalink: POST, nsfw: true }),
    elsewhere: await keep(3, { site: "bluesky", permalink: "https://bsky.app/profile/a/post/b", nsfw: true }),
  };
}

describe("clearInheritedNsfw", () => {
  it("unmarks comment pictures once, and leaves posts and other sites alone", async () => {
    const { storage, comment, post, elsewhere } = await library();
    const store = flags();
    expect(await clearInheritedNsfw(storage, store)).toBe(1);
    expect((await storage.getCapture(comment))!.source.nsfw).toBe(false);
    // The change is an edit of the source, so it reaches the other browsers.
    expect((await storage.getCapture(comment))!.clock?.source).toBeDefined();
    expect((await storage.getCapture(post))!.source.nsfw).toBe(true);
    expect((await storage.getCapture(elsewhere))!.source.nsfw).toBe(true);
    expect(store.kept[NSFW_INHERITED_KEY]).toBe(true);
  });

  it("leaves a mark another browser set by hand after the mark could be set, so a late update doesn't undo it everywhere", async () => {
    const { storage, comment } = await library();
    // Synced in from an updated browser: its pass cleared the inherited mark, then the person set it by hand.
    await updateCapture(storage, comment, (c) => withNsfw(c, false, new Date("2026-12-18T08:00:00.000Z")));
    await updateCapture(storage, comment, (c) => withNsfw(c, true, new Date("2026-12-18T09:00:00.000Z")));
    expect(await clearInheritedNsfw(storage, flags())).toBe(0);
    expect((await storage.getCapture(comment))!.source.nsfw).toBe(true);
  });

  it("never runs twice: a mark the person sets afterwards stays", async () => {
    const { storage, comment } = await library();
    const store = flags();
    await clearInheritedNsfw(storage, store);
    await storage.putCapture(withNsfw((await storage.getCapture(comment))!, true));
    expect(await clearInheritedNsfw(storage, store)).toBeUndefined();
    expect((await storage.getCapture(comment))!.source.nsfw).toBe(true);
  });
});
