import { buildCapture, mayHaveBetter } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { describe, expect, it, vi } from "vitest";
import { keepEdited, keepMade } from "../maker-keep";
import { KeptIndex } from "../kept";
import { PickerBackend, type PickerImages } from "./backend";
import type { PickerItem, PickerSearchResponse } from "./messages";
import { flipVersion, withVersions } from "./tile";

/**
 * Every kind of record the lists show, through the picker's item: the popup,
 * the sidebar and the in-page picker all act on `link` and `made`. A picture
 * made on the device (a GIF maker cut, an AI edit) carries the source of
 * what it was made from, so nothing may treat that source as its address.
 */
const NOW = new Date("2026-12-03T10:00:00.000Z");
const video = { site: "reddit", permalink: "https://www.reddit.com/r/x/comments/a/b/", originalMediaUrl: "https://v.redd.it/a/CMAF_720.mp4", nsfw: false };
const recipe = {
  startMs: 1000, endMs: 4000, fps: 15, width: 480, speed: 1, direction: "forward" as const, plays: 0, colors: 256, dither: false,
  captions: [{ text: "cut", position: "bottom" as const, size: 0.1, style: "meme" as const }],
  stickers: [],
  format: "gif" as const,
};
const gifBytes = (tag: string) => new Blob([new TextEncoder().encode(`GIF89a${tag}`), new Uint8Array([0x2c, 0, 0, 0, 0, 0x2c])], { type: "image/gif" });

async function library() {
  const storage = new MemoryStorage();
  const put = async (file: Blob, source: typeof video, title: string) => {
    const c = await buildCapture({ file, source, context: { postTitle: title, replies: [] } });
    await storage.putCapture(c);
    await storage.putFile(c.contentHash, file);
    return c;
  };
  const still = await put(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1])], { type: "image/png" }), { ...video, originalMediaUrl: "https://i.redd.it/still.png" }, "still");
  const gif = await put(gifBytes("plain"), { ...video, originalMediaUrl: "https://i.redd.it/plain.gif" }, "gif");
  const from = await put(new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 1])], { type: "video/mp4" }), video, "video");
  const cut = await keepMade(storage, { gif: gifBytes("cut"), recipe, source: video, context: { postTitle: "cut", replies: [] }, from }, NOW);
  const edit = await keepEdited(
    storage,
    {
      file: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2])], { type: "image/png" }),
      source: still.source,
      context: { postTitle: "edit", replies: [] },
      from: still,
      edited: { fromIds: [still.id], names: [""], mode: "each", marks: [], action: "change-caption", fields: {}, prompt: "p", provider: "gemini", model: "m", params: {} },
    },
    NOW,
  );
  return { storage, ids: { still: still.id, gif: gif.id, video: from.id, cut: cut.id, edit: edit.id } };
}

const images: PickerImages = {
  thumbnail: vi.fn(async () => "data:image/webp;base64,AA"),
  toPng: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
};

describe("made pictures in every list", () => {
  it("gives each kind of record the address it can honestly be shared by", async () => {
    const { storage, ids } = await library();
    const backend = new PickerBackend(storage, images, () => NOW);
    const found = (await backend.handle({ type: "gonnakeepthis/picker-search", text: "", limit: 40, have: [], session: "m" })) as PickerSearchResponse;
    if (!found.ok) throw new Error(found.error);
    // The AI edit and the still it was made from are one tile; each is still its own item under it.
    const by = (id: string) => withVersions(found.items).find((i) => i.id === id) as PickerItem;
    const pile = found.items.find((i) => i.versions)!;
    expect(pile.versions!.map((v) => [v.id, v.version])).toEqual([
      [ids.still, "original"],
      [ids.edit, "AI edit"],
    ]);
    expect(found.items.filter((i) => i.id === ids.still || i.id === ids.edit)).toHaveLength(1);
    expect(flipVersion(pile, 1)!.id).not.toBe(pile.id);
    expect(by(ids.still)).toMatchObject({ link: "https://i.redd.it/still.png", animated: false });
    expect(by(ids.still).made).toBeUndefined();
    expect(by(ids.gif)).toMatchObject({ link: "https://i.redd.it/plain.gif" });
    expect(by(ids.video)).toMatchObject({ link: video.originalMediaUrl, animated: true });
    // The cut is a GIF of its own: no link (the source is the whole video), marked as made.
    expect(by(ids.cut)).toMatchObject({ made: "cut", mimeType: "image/gif" });
    expect(by(ids.cut).link).toBeUndefined();
    expect(by(ids.edit)).toMatchObject({ made: "edit" });
    expect(by(ids.edit).link).toBeUndefined();
  });

  it("plays a made GIF on hover like any other, and serves its own file", async () => {
    const { storage, ids } = await library();
    const backend = new PickerBackend(storage, images, () => NOW);
    const preview = await backend.file({ type: "gonnakeepthis/picker-file", id: ids.cut, as: "preview" });
    expect(preview.ok).toBe(true);
    const original = await backend.file({ type: "gonnakeepthis/picker-file", id: ids.cut, as: "original" });
    if (!original.ok) throw new Error(original.error);
    expect(original.mimeType).toBe("image/gif");
    expect(atob(original.data)).toContain("cut");
  });

  it("does not call the source video kept, nor look for a 'better original' of a made picture", async () => {
    const { storage, ids } = await library();
    const index = new KeptIndex(storage);
    // The video was kept too in this library; drop it, and its address must no longer read as kept.
    await storage.deleteCapture(ids.video);
    expect(await index.lookup([video.originalMediaUrl])).toBeUndefined();
    for (const id of [ids.cut, ids.edit]) expect(mayHaveBetter((await storage.getCapture(id))!)).toBe(false);
  });
});
