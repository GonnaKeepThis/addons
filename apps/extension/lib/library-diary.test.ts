import { MemoryStorage } from "@gonnakeepthis/core/testing";
import { addTags, seedLibrary, withFavourite, withUse } from "@gonnakeepthis/library";
import { describe, expect, it } from "vitest";
import { editEntries } from "./library-diary";

const NOW = new Date("2026-11-28T10:00:00.000Z");
const render = async (_: unknown, i: number) => new Blob([new Uint8Array([i, i + 1])], { type: "image/png" });

describe("editEntries", () => {
  it("reads tags, favourites and uses off the record before and after", async () => {
    const [c] = await seedLibrary(new MemoryStorage(), render, undefined, NOW.getTime());
    const ctx = { from: "library" as const, text: "", keepWords: false, now: NOW };
    expect(editEntries(c, addTags(c!, ["zz-new", "yy-new"]), ctx)).toEqual([{ kind: "library", action: "tag", count: 2, source: "typed" }]);
    expect(editEntries(c, withFavourite(c!, !c!.user.favourite), ctx)[0]).toMatchObject({ action: c!.user.favourite ? "unfavourite" : "favourite" });
    const [pick] = editEntries(c, withUse(c!, NOW), { ...ctx, action: "downloaded", text: "secret words" });
    expect(pick).toMatchObject({ kind: "pick", from: "library", action: "downloaded", typed: true, words: 2 });
    expect(pick).not.toHaveProperty("text");
    expect(editEntries(undefined, c!, ctx)).toEqual([]);
  });
});
