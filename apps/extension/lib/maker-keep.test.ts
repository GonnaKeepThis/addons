import { describe, expect, it } from "vitest";
import { buildCapture, CAPTURE_SCHEMA_VERSION } from "@gonnakeepthis/core";
import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { keepMade } from "./maker-keep";

const recipe = {
  startMs: 1000, endMs: 4000, fps: 15, width: 480, speed: 1, direction: "forward" as const, plays: 0, colors: 256, dither: false,
  captions: [{ text: "când vine\nșeful", position: "bottom" as const, size: 0.1, style: "meme" as const }],
  stickers: [],
  format: "gif" as const,
};
const source = { site: "reddit", permalink: "https://www.reddit.com/r/x/comments/a/b/", originalMediaUrl: "https://v.redd.it/a/CMAF_720.mp4", nsfw: false };

describe("keepMade", () => {
  it("keeps the GIF with its recipe, the source's context and tags, and the words as text", async () => {
    const storage = new MemoryStorage();
    const from = await buildCapture({ file: new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 1])], { type: "video/mp4" }), source, context: { postTitle: "balcon", replies: [] } });
    await storage.putCapture({ ...from, user: { ...from.user, tags: ["ceausescu"] } });
    const gif = new Blob([new TextEncoder().encode("GIF89a-made")], { type: "image/gif" });
    const kept = await keepMade(storage, { gif, recipe, source, context: { postTitle: "balcon", replies: [] }, from: (await storage.getCapture(from.id))! });
    expect(kept.status).toBe("saved");
    const c = (await storage.getCapture(kept.id))!;
    expect(c.made).toMatchObject({ fromId: from.id, recipe: { startMs: 1000 } });
    expect(c.context).toMatchObject({ postTitle: "balcon", mediaText: "când vine șeful" });
    expect(c.user.tags).toEqual(["ceausescu"]);
    expect(c.schemaVersion).toBe(CAPTURE_SCHEMA_VERSION);
    expect(await storage.getFile(c.contentHash)).toBeDefined();
  });
});
