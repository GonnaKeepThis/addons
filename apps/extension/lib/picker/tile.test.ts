import { describe, expect, it } from "vitest";
import type { PickerItem } from "./messages";
import { clickAction, copyPlan, emptyText, enterWord, sendNote, factsOf, fitsSeveral, footerKeys, hintActions, moreKeys, sectionStarts, sendPlan, sendWord, severalHere, tileBadge, tileTitle, typeBadge, type PickerPlace } from "./tile";
import { pickerKey } from "./keys";

const item = (over: Partial<PickerItem> = {}): PickerItem => ({
  id: "a",
  contentHash: "h",
  mimeType: "image/png",
  animated: false,
  tags: [],
  originalMediaUrl: "https://i.redd.it/a.png",
  permalink: "https://reddit.com/r/x/1",
  link: "https://i.redd.it/a.png",
  ...over,
});
const still = item();
const gif = item({ mimeType: "image/gif", animated: true, link: "https://i.redd.it/a.gif" });
const made = item({ mimeType: "image/gif", animated: true, link: undefined, made: "cut" });

/** The in-page picker beside a box that takes the picture, beside one that doesn't, and the popup or sidebar. */
const BOX: PickerPlace = { inserts: true, menu: true, opens: true, file: false };
const NO_BOX: PickerPlace = { inserts: false, menu: true, opens: true, file: false };
const POPUP: PickerPlace = { inserts: false, menu: false, opens: true, file: true };

describe("what Send and Copy do, per place", () => {
  it.each([
    ["still", still, ["insert", "copy", "copy"], ["copy", "copy", "copy"]],
    ["GIF", gif, ["insert", "menu", "link"], ["menu", "menu", "link"]],
    ["made GIF", made, ["insert", "menu", "open"], ["menu", "menu", "open"]],
  ] as const)("%s", (_, it_, send, copy) => {
    expect([BOX, NO_BOX, POPUP].map((p) => sendPlan(it_, p))).toEqual(send);
    expect([BOX, NO_BOX, POPUP].map((p) => copyPlan(it_, p))).toEqual(copy);
  });

  it("never quietly flattens: a GIF goes as a video where the site would make it still", () => {
    const whatsapp: PickerPlace = { ...BOX, sends: { name: "WhatsApp", gif: "still" } };
    expect(sendPlan(gif, whatsapp)).toBe("video");
    expect(enterWord(gif, whatsapp)).toBe("Send as video");
    expect(sendNote(gif, whatsapp)).toBe("WhatsApp turns pasted GIFs still, so it goes as a short video.");
    // A still and a video go in as they are.
    expect(sendPlan(still, whatsapp)).toBe("insert");
    expect(sendPlan(item({ mimeType: "video/mp4", animated: true }), whatsapp)).toBe("insert");
    expect(sendNote(still, whatsapp)).toBe("");
  });

  it("sends the link of a picture too big for the site, and says so first", () => {
    const discord: PickerPlace = { ...BOX, sends: { name: "Discord", gif: "whole", maxBytes: 10 * 1024 * 1024 } };
    const big = { ...gif, facts: { bytes: 14 * 1024 * 1024, keptAt: "2026-12-01T00:00:00Z", uses: 0 } };
    expect(sendPlan(big, discord)).toBe("link");
    expect(enterWord(big, discord)).toBe("Copy link");
    expect(sendNote(big, discord)).toBe("14 MB is more than Discord takes (10 MB), so its link goes instead.");
    expect(sendPlan({ ...big, link: undefined }, discord)).toBe("menu");
    expect(sendPlan({ ...gif, facts: { ...big.facts, bytes: 2_000_000 } }, discord)).toBe("insert");
  });

  it("sends the link where the box refuses the kind (a community without GIFs)", () => {
    const pics: PickerPlace = { ...NO_BOX, refuses: "no GIFs here" };
    expect(sendPlan(gif, pics)).toBe("link");
    expect(sendNote(gif, pics)).toBe("No GIFs here, so its link goes instead.");
    expect(sendPlan(made, pics)).toBe("menu");
  });

  it("calls ↵ 'open' only where it opens", () => {
    expect(sendWord(made, POPUP)).toBe("open");
    expect(sendWord(made, NO_BOX)).toBe("send");
    expect(sendWord(undefined, POPUP)).toBe("send");
  });
});

describe("hint row", () => {
  it("lists the same actions in the same order everywhere, minus what the place can't do", () => {
    expect(hintActions(gif, NO_BOX)).toEqual(["send", "copy", "open", "download", "link", "peek"]);
    expect(hintActions(gif, POPUP, true)).toEqual(["send", "copy", "open", "download", "link", "file", "peek"]);
    expect(hintActions(still, POPUP, false)).toEqual(["send", "copy", "open", "download", "link", "peek"]);
  });
  it("drops copy and open when ↵ already opens a made picture, and link when it has none", () => {
    expect(hintActions(made, POPUP, true)).toEqual(["send", "download", "file", "peek"]);
    expect(hintActions(made, NO_BOX)).toEqual(["send", "copy", "open", "download", "peek"]);
  });
});

describe("tile facts", () => {
  it("badges moving pictures the same as the library", () => {
    expect(typeBadge(still)).toBe("");
    expect(typeBadge(gif)).toBe("GIF");
    expect(typeBadge(item({ mimeType: "image/webp", animated: true }))).toBe("ANIM");
    expect(typeBadge(item({ mimeType: "video/mp4", animated: true }))).toBe("VIDEO");
  });
  it("puts why, what, tags and shelves in the tooltip", () => {
    expect(tileTitle(item({ title: "Smug", place: "r/pics", tags: ["a", "b"], why: "agreeing", shelves: ["Work"] }))).toBe(
      "Suggested: agreeing\nSmug · r/pics\na, b\nIn Work",
    );
  });
  it("says why a grid is empty", () => {
    expect(emptyText(" smug ", 5).title).toBe("Nothing for “smug”.");
    expect(emptyText("", 5, true).title).toBe("Nothing with these filters.");
    expect(emptyText("", 0).title).toBe("Nothing kept yet.");
    expect(emptyText("", 0, false, "all").title).toBe("Nothing kept yet.");
    // Narrowed: shelf pictures may be hidden, so never "nothing kept".
    expect(emptyText("", 0, false, "mine").title).toBe("Nothing of your own yet.");
    expect(emptyText("", 0, false, "shelf-1").title).toBe("Nothing in this library yet.");
    // Only an empty library offers the ways in.
    expect(emptyText("", 0).start).toBe(true);
    expect(emptyText("", 0, false, "mine").start).toBeUndefined();
    expect(emptyText("x", 0).start).toBeUndefined();
  });
});

describe("sections", () => {
  it("starts each non-empty section where the one before ends, within the items shown", () => {
    const starts = sectionStarts(
      [
        { id: "recent", count: 2 },
        { id: "new", count: 0 },
        { id: "go-to", count: 3 },
        { id: "rest", count: 50 },
      ],
      10,
    );
    expect([...starts]).toEqual([
      [0, "recent"],
      [2, "go-to"],
      [5, "rest"],
    ]);
    expect([...sectionStarts([{ id: "recent", count: 4 }, { id: "rest", count: 9 }], 3)]).toEqual([[0, "recent"]]);
  });
});

describe("picker keys", () => {
  const key = (k: string, more: Partial<KeyboardEvent> = {}) => ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...more });
  const grid = { selected: 0, count: 10, columns: 4, starts: [0, 2] };

  it("moves by sectioned rows, the same in every picker", () => {
    // Row 1: 0-1 (a short section), row 2: 2-5.
    expect(pickerKey(key("ArrowDown"), grid, POPUP)).toEqual({ move: 2 });
    expect(pickerKey(key("ArrowRight"), { ...grid, selected: 1 }, NO_BOX)).toEqual({ move: 2 });
  });
  it("sends, copies, opens and downloads from the key map", () => {
    expect(pickerKey(key("Enter"), grid, POPUP)).toEqual({ act: "send" });
    expect(pickerKey(key("c", { ctrlKey: true }), grid, POPUP)).toEqual({ act: "copy" });
    expect(pickerKey(key("Enter", { metaKey: true }), grid, POPUP)).toEqual({ act: "open" });
    expect(pickerKey(key("Enter", { shiftKey: true }), grid, NO_BOX)).toEqual({ act: "download" });
    expect(pickerKey(key("d", { metaKey: true }), grid, NO_BOX)).toBeUndefined();
    expect(pickerKey(key("Enter", { altKey: true }), grid, NO_BOX)).toEqual({ act: "link" });
  });
  it("leaves to the search box what the place can't do, and copying selected words", () => {
    expect(pickerKey(key("Enter", { metaKey: true, shiftKey: true }), grid, NO_BOX)).toBeUndefined();
    expect(pickerKey(key("Enter", { metaKey: true, shiftKey: true }), grid, POPUP)).toEqual({ act: "file" });
    expect(pickerKey(key("Enter", { metaKey: true }), grid, { opens: false, file: false })).toBeUndefined();
    expect(pickerKey(key("c", { metaKey: true }), grid, POPUP, { selectionStart: 0, selectionEnd: 3 })).toBeUndefined();
    expect(pickerKey(key("a"), grid, POPUP)).toBeUndefined();
    expect(pickerKey(key("Enter", { isComposing: true } as Partial<KeyboardEvent>), grid, POPUP)).toBeUndefined();
    expect(pickerKey(key("Enter"), { ...grid, count: 0 }, POPUP)).toBeUndefined();
  });
});

describe("the footer", () => {
  const MAC = true;
  it("shows only what Enter does, named for what it does here", () => {
    expect(footerKeys(still, BOX, undefined, false, MAC)).toEqual([{ key: "↵", word: "Send", action: "send" }]);
    expect(footerKeys(still, NO_BOX, undefined, false, MAC)[0]!.word).toBe("Copy");
    expect(footerKeys(gif, NO_BOX, undefined, false, MAC)[0]!.word).toBe("Options");
    expect(footerKeys(gif, POPUP, undefined, false, MAC)[0]!.word).toBe("Copy link");
    expect(footerKeys(made, POPUP, undefined, false, MAC)[0]!.word).toBe("Open");
  });
  it("shows nothing to press when nothing is selected", () => {
    expect(footerKeys(undefined, BOX)).toEqual([]);
    expect(moreKeys(undefined, BOX)).toEqual([]);
  });
  it("swaps to what the held modifiers do", () => {
    const held = (h: Partial<{ mod: boolean; shift: boolean; alt: boolean }>) => ({ mod: false, shift: false, alt: false, ...h });
    expect(footerKeys(gif, BOX, held({ shift: true }), false, MAC).map((k) => k.word)).toEqual(["Download"]);
    expect(footerKeys(gif, BOX, held({ alt: true }), false, MAC).map((k) => k.word)).toEqual(["Link"]);
    expect(footerKeys(still, BOX, held({ mod: true }), false, MAC).map((k) => `${k.key} ${k.word}`)).toEqual(["⌘C Copy", "⌘↵ Open", "⌘I Peek"]);
    // A made GIF has no link: nothing for ⌥.
    expect(footerKeys(made, BOX, held({ alt: true }), false, MAC)).toEqual([]);
  });
  it("lists everything in the ⋯ list, Enter first", () => {
    expect(moreKeys(gif, BOX, false, MAC).map((k) => `${k.key} ${k.word}`)).toEqual(["↵ Send", "⌘C Copy", "⌘↵ Open", "⇧↵ Download", "⌥↵ Link", "⌘I Peek"]);
  });
  it("names the kind and the place as facts; tiles mark only videos", () => {
    expect(factsOf({ ...gif, place: "r/x" })).toBe("GIF · r/x");
    expect(factsOf({ ...still, place: "r/x" })).toBe("r/x");
    expect(tileBadge(gif)).toBe("");
    expect(tileBadge({ mimeType: "video/mp4", animated: true })).toBe("VIDEO");
  });
  it("leaves ⌘ and ⇧ clicks to picking several; Alt copies the link", () => {
    expect(clickAction({ altKey: true })).toBe("link");
    expect(clickAction({ altKey: false })).toBe("send");
  });
});

describe("picking several", () => {
  it("only beside a box that takes several and takes the picture", () => {
    expect(severalHere({ insertable: true, several: { max: 10 } }, true)).toEqual({ max: 10 });
    expect(severalHere({ insertable: true, several: { max: 10 } }, false)).toBeUndefined();
    expect(severalHere({ insertable: true }, true)).toBeUndefined();
    expect(severalHere(undefined, true)).toBeUndefined();
  });
  it("keeps moving pictures out where they go alone", () => {
    expect(fitsSeveral(gif, { stillsOnly: true })).toBe(false);
    expect(fitsSeveral(still, { stillsOnly: true })).toBe(true);
    expect(fitsSeveral(gif, {})).toBe(true);
  });
});
