// @vitest-environment happy-dom
import type { ComposerSite, SiteAdapter } from "@gonnakeepthis/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PickerItem, PickerRequest } from "./messages";
import { createPicker, type Picker, type PickerClipboard } from "./overlay";

const item = (n: number, extra: Partial<PickerItem> = {}): PickerItem => ({
  id: `id${n}`,
  contentHash: `${n}`.padStart(64, "0"),
  mimeType: "image/png",
  animated: false,
  title: `Item ${n}`,
  place: "r/funny",
  tags: [`tag${n}`],
  originalMediaUrl: `https://i.redd.it/${n}.png`,
  permalink: `https://www.reddit.com/r/funny/comments/${n}/`,
  link: extra.originalMediaUrl ?? `https://i.redd.it/${n}.png`,
  thumb: "data:image/webp;base64,AAAA",
  ...extra,
});

const ITEMS = [item(0), item(1), item(2, { mimeType: "image/gif", animated: true, originalMediaUrl: "https://i.redd.it/2.gif" }), item(3), item(4)];

let picker: Picker;
/** When set, the worker answers as if a shelf "Crew" were joined. */
let scoped = false;
/** When set, the library holds this many stills, answered a page at a time. */
let big = 0;
/** When set, the first picture has two more versions under its tile. */
let piled = false;
const VERSIONS = [item(0, { version: "original" }), item(50, { title: "Item 0 with RUN", version: "words added", made: "cut" }), item(51, { title: "Item 0 with a hat", version: "AI edit", made: "edit" })];
let shadow: ShadowRoot;
let sent: PickerRequest[];
let clipboard: PickerClipboard & { images: Blob[]; texts: string[] };
let download: ReturnType<typeof vi.fn<(blob: Blob, name: string) => void>>;

function setup(adapter?: SiteAdapter, fallback?: ComposerSite) {
  sent = [];
  const images: Blob[] = [];
  const texts: string[] = [];
  clipboard = {
    images,
    texts,
    writeImage: async (png) => void images.push(await png),
    writeText: async (t) => void texts.push(t),
  };
  download = vi.fn<(blob: Blob, name: string) => void>();
  const send = async (request: PickerRequest) => {
    sent.push(request);
    if (request.type === "gonnakeepthis/picker-around")
      return { ok: true, doors: [{ id: "page", title: "From the same post", count: 2 }, { id: "tags", title: "Shares a tag", count: 1 }] };
    if (request.type === "gonnakeepthis/picker-search") {
      if (request.around) {
        const items = ITEMS.slice(0, request.around.only ? 3 : 5);
        return { ok: true, items, total: items.length, sections: request.around.only ? undefined : [{ id: "page", count: 3, title: "From the same post" }, { id: "rest", count: 2 }] };
      }
      if (big) {
        const all = Array.from({ length: big }, (_, n) => item(100 + n));
        const from = request.offset ?? 0;
        return { ok: true, items: all.slice(from, from + request.limit), total: big, order: request.order ?? "top" };
      }
      if (!request.text && request.replyTo) {
        const items = [item(9, { why: "you used it for bad news before" }), ...ITEMS];
        return { ok: true, items, total: items.length, suggested: true };
      }
      const all = piled ? [{ ...VERSIONS[0]!, versions: VERSIONS }, ...ITEMS.slice(1)] : ITEMS;
      const items = all.filter((i) => !request.text || i.tags.some((t) => t.startsWith(request.text)));
      if (scoped) {
        const scope = request.scope ?? "crew";
        const shown = scope === "crew" ? items.slice(0, 2).map((i) => ({ ...i, shelves: ["Crew"] })) : items;
        const scopes = [
          { id: "all", name: "All" },
          { id: "mine", name: "Mine" },
          { id: "crew", name: "Crew" },
        ];
        return { ok: true, items: shown, total: shown.length, scopes, scope };
      }
      return { ok: true, items, total: items.length };
    }
    if (request.type === "gonnakeepthis/picker-file")
      return { ok: true, mimeType: request.as === "png" ? "image/png" : request.as === "video" ? "video/mp4" : "image/gif", data: btoa("bytes"), name: request.as === "video" ? "x.mp4" : "x.gif" };
    return { ok: true };
  };
  // The picker's shadow root is closed; catch it as it is created.
  const attach = HTMLElement.prototype.attachShadow;
  vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (this: HTMLElement, init) {
    const root = attach.call(this, init);
    if (this.tagName === "GONNAKEEPTHIS-PICKER") shadow = root;
    return root;
  });
  picker = createPicker({ send, clipboard, download, adapter, ...(fallback ? { fallback } : {}) });
}

const settle = () => new Promise((r) => setTimeout(r, 120));
const input = () => shadow.querySelector("input")!;
const tiles = () => [...shadow.querySelectorAll(".tile")];
const selectedIndex = () => tiles().findIndex((t) => t.getAttribute("aria-selected") === "true");
const key = (k: string, init: KeyboardEventInit = {}) =>
  input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, composed: true, cancelable: true, ...init }));

beforeEach(() => {
  document.body.innerHTML = `<textarea id="reply"></textarea>`;
  (document.getElementById("reply") as HTMLTextAreaElement).focus();
});
afterEach(() => {
  scoped = false;
  big = 0;
  piled = false;
  picker.destroy();
  vi.restoreAllMocks();
});

describe("quick picker", () => {
  it("flips a picture's versions in place with ⌥→ and ⌥←, and sends the one showing", async () => {
    piled = true;
    setup();
    picker.open();
    await settle();
    expect(tiles()).toHaveLength(5);
    const corner = () => tiles()[0]!.querySelector(".corner")?.textContent;
    expect(corner()).toBe("1/3");
    expect(shadow.querySelector(".hint")!.textContent).toContain("next version");
    key("ArrowRight", { altKey: true });
    expect(corner()).toBe("2/3");
    expect(tiles()).toHaveLength(5);
    expect(selectedIndex()).toBe(0);
    expect(shadow.querySelector(".info")!.textContent).toContain("Item 0 with RUN");
    expect(shadow.querySelector(".info")!.textContent).toContain("words added 2/3");
    key("ArrowLeft", { altKey: true });
    key("ArrowLeft", { altKey: true });
    expect(corner()).toBe("3/3");
    key("Enter");
    await settle();
    expect(sent.some((r) => r.type === "gonnakeepthis/picker-file" && r.id === "id51")).toBe(true);
    // A picture on its own has nothing to flip to.
    picker.open();
    await settle();
    key("ArrowRight");
    key("ArrowRight", { altKey: true });
    expect(selectedIndex()).toBe(1);
    expect(tiles()[1]!.getAttribute("aria-label")).toBe("Item 1");
  });

  it("shows scope chips when shelves are joined, opens on the site's scope, and Tab moves between them", async () => {
    scoped = true;
    setup();
    picker.open();
    await settle();
    const chips = () => [...shadow.querySelectorAll(".scopes button")];
    expect(chips().map((c) => c.textContent)).toEqual(["All", "Mine", "Crew"]);
    expect(chips()[2]!.getAttribute("aria-pressed")).toBe("true");
    expect(tiles()).toHaveLength(2);
    expect(tiles()[0]!.querySelector(".shelf")).not.toBeNull();
    expect(shadow.querySelector(".info")!.textContent).toContain("in Crew");
    key("Tab");
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: "gonnakeepthis/picker-search", scope: "all" });
    expect(tiles()).toHaveLength(5);
    (chips()[1] as HTMLButtonElement).click();
    await settle();
    expect(sent.at(-1)).toMatchObject({ scope: "mine" });
    (shadow.querySelector(".more") as HTMLButtonElement).click();
    expect(shadow.querySelector(".pop[aria-label='Actions']")!.textContent).toContain("Tab moves between your libraries");
  });

  it("loads more as the grid scrolls, with no cap", async () => {
    big = 130;
    setup();
    picker.open();
    await settle();
    expect(tiles()).toHaveLength(40);
    expect(shadow.textContent).not.toContain("Type to narrow down");
    const grid = shadow.querySelector(".grid") as HTMLElement;
    // The grid's end in view: it keeps loading until it fills or the list ends (here the fake grid never fills).
    Object.defineProperty(grid, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(grid, "clientHeight", { configurable: true, value: 300 });
    grid.scrollTop = 700;
    grid.dispatchEvent(new Event("scroll"));
    await settle();
    expect(tiles()).toHaveLength(130);
    expect(sent.filter((r) => r.type === "gonnakeepthis/picker-search").map((r) => (r as { offset?: number }).offset ?? 0)).toEqual([0, 40, 80, 120]);
    expect((shadow.querySelector(".loading") as HTMLElement).hidden).toBe(true);
  });

  it("changes the order from the corner where the count was, and shows the one the worker remembers", async () => {
    big = 10;
    setup();
    picker.open();
    await settle();
    expect(shadow.querySelector(".order")!.textContent).toBe("Top");
    expect(shadow.querySelector(".count")!.textContent).toBe("");
    (shadow.querySelector(".order") as HTMLButtonElement).click();
    const choices = [...shadow.querySelectorAll(".pop[aria-label='Order'] button")];
    expect(choices.map((c) => c.firstChild!.textContent)).toEqual(["Top", "Newest", "Most used", "Last used"]);
    (choices[1] as HTMLButtonElement).click();
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: "gonnakeepthis/picker-search", order: "newest" });
    expect(shadow.querySelector(".order")!.textContent).toBe("Newest");
    expect(document.activeElement?.tagName).toBe("GONNAKEEPTHIS-PICKER");
  });

  it("shows no keys when nothing is selected", async () => {
    setup();
    picker.open();
    await settle();
    input().value = "zzz";
    input().dispatchEvent(new Event("input"));
    await settle();
    expect(tiles()).toHaveLength(0);
    expect(shadow.querySelector(".hint")!.textContent).toBe("");
    expect((shadow.querySelector(".more") as HTMLElement).hidden).toBe(true);
  });

  it("picks several only where the box takes several, and sends them in order", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const }));
    setup(undefined, { site: "discord", findComposer: () => ({ element: reply, anchor: reply, insertable: true, several: { max: 10 } }), insertIntoComposer });
    picker.open();
    await settle();
    expect(shadow.querySelector(".panel")!.hasAttribute("data-several")).toBe(true);
    (tiles()[3] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
    (tiles()[1] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
    // Once some are picked, a plain click adds too.
    (tiles()[4] as HTMLElement).click();
    expect(tiles().map((t) => t.querySelector(".tick")!.textContent)).toEqual(["", "2", "", "1", "3"]);
    expect(shadow.querySelector(".info")!.textContent).toContain("3 picked");
    expect(shadow.querySelector(".hint")!.textContent).toBe("↵Send 3");
    // Esc lets go of the picked ones first, then closes.
    key("Escape");
    expect(picker.isOpen).toBe(true);
    expect(shadow.querySelectorAll(".tile[data-picked]")).toHaveLength(0);
    // ⇧-click picks the run from the selected tile.
    (tiles()[0] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    (tiles()[2] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    expect(tiles().map((t) => t.querySelector(".tick")!.textContent)).toEqual(["1", "2", "3", "", ""]);
    key("Escape");
    key("Escape");
    expect(picker.isOpen).toBe(false);
  });

  it("sends the picked pictures one after another and counts each", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const }));
    setup(undefined, { site: "discord", findComposer: () => ({ element: reply, anchor: reply, insertable: true, several: { max: 10 } }), insertIntoComposer });
    picker.open();
    await settle();
    (tiles()[1] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
    (tiles()[0] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
    key("Enter");
    await settle();
    expect(insertIntoComposer).toHaveBeenCalledTimes(2);
    const used = sent.filter((r) => r.type === "gonnakeepthis/picker-used").map((r) => (r as { id: string }).id);
    expect(used.sort()).toEqual(["id0", "id1"]);
    expect(shadow.querySelector(".toast")?.textContent).toBe("2 in the reply box");
  });

  it("keeps one picture per reply where the box takes one", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const }));
    setup(undefined, { site: "web", findComposer: () => ({ element: reply, anchor: reply, insertable: true }), insertIntoComposer });
    picker.open();
    await settle();
    expect(shadow.querySelector(".panel")!.hasAttribute("data-several")).toBe(false);
    (tiles()[1] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true }));
    await settle();
    // A ⌘-click there just sends, like any click.
    expect(insertIntoComposer).toHaveBeenCalledTimes(1);
  });

  it("shows no chips without shelves", async () => {
    setup();
    picker.open();
    await settle();
    expect((shadow.querySelector(".scopes") as HTMLElement).hidden).toBe(true);
  });

  it("asks for suggestions for the comment being replied to, and says why", async () => {
    const reply = document.getElementById("reply")!;
    setup({ site: "reddit", findComposer: () => ({ element: reply, anchor: reply, insertable: false, replyTo: "prod is down" }) } as unknown as SiteAdapter);
    picker.open();
    await settle();
    const request = sent.find((r) => r.type === "gonnakeepthis/picker-search");
    expect(request).toMatchObject({ text: "", replyTo: "prod is down" });
    expect(shadow.querySelector(".count")!.textContent).toBe("Picked for this reply");
    // No browser tooltip and no hover card on the tile: the footer says why, the Peek (⌘I) says more.
    expect(tiles()[0]!.hasAttribute("title")).toBe(false);
    expect(tiles()[0]!.hasAttribute("data-card")).toBe(false);
    expect(shadow.querySelector(".info .why")!.textContent).toBe("Suggested: you used it for bad news before");
  });

  it("peeks on ⌘I beside the panel, follows the arrows, opens a door, and Esc steps back one thing at a time", async () => {
    setup();
    picker.open();
    await settle();
    const peek = () => shadow.querySelector<HTMLElement>(".peek")!;
    key("ArrowRight");
    await new Promise((r) => setTimeout(r, 560));
    expect(peek().hidden).toBe(true); // nothing on hover or arrows: the Peek is asked for
    key("i", { metaKey: true });
    expect(peek().hidden).toBe(false);
    expect(peek().querySelector("h3")!.textContent).toBe(ITEMS[1]!.title);
    expect(peek().querySelector("dl")!.textContent).toContain("Kind");
    expect(peek().querySelector(".gk-hc-keys")!.textContent).toContain("↵");
    await settle();
    expect(sent.find((r) => r.type === "gonnakeepthis/picker-around")).toMatchObject({ id: ITEMS[1]!.id });
    expect([...peek().querySelectorAll(".door")].map((d) => d.textContent)).toEqual(["From the same post2", "Shares a tag1", "Everything, closest first"]);
    key("ArrowRight"); // it follows the selection at once
    expect(peek().querySelector("h3")!.textContent).toBe(ITEMS[2]!.title);
    await settle();
    (peek().querySelector(".door") as HTMLButtonElement).click();
    await settle();
    const lastSearch = () => sent.filter((r) => r.type === "gonnakeepthis/picker-search").at(-1);
    expect(lastSearch()).toMatchObject({ text: "", around: { id: ITEMS[2]!.id, only: "page" } });
    expect(tiles()).toHaveLength(3);
    expect(shadow.querySelector(".around-chip")!.textContent).toContain("From the same post");
    key("Escape"); // the Peek first
    expect(peek().hidden).toBe(true);
    expect(picker.isOpen).toBe(true);
    key("Escape"); // then the door
    await settle();
    expect(shadow.querySelector<HTMLElement>(".around-chip")!.hidden).toBe(true);
    expect(lastSearch()).not.toHaveProperty("around");
    expect(tiles()).toHaveLength(5);
    key("Escape"); // then the picker
    expect(picker.isOpen).toBe(false);
  });

  it("opens with the library, focused on the search box", async () => {
    setup();
    picker.open();
    await settle();
    expect(picker.isOpen).toBe(true);
    expect(shadow.activeElement).toBe(input());
    expect(tiles()).toHaveLength(5);
    expect(selectedIndex()).toBe(0);
    // Nearly everything is a GIF: no badge says so; the footer names the kind.
    expect(tiles()[2]?.querySelector(".badge")).toBeNull();
    key("ArrowRight");
    key("ArrowRight");
    expect(shadow.querySelector(".info .facts")!.textContent).toBe("GIF · r/funny");
  });

  it("searches as you type and ignores stale answers", async () => {
    setup();
    picker.open();
    await settle();
    input().value = "tag3";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: "gonnakeepthis/picker-search", text: "tag3" });
    expect(tiles()).toHaveLength(1);
    expect(shadow.querySelector(".info")?.textContent).toContain("Item 3");
  });

  it("copies a still on Enter, counts the use, closes and gives focus back to the reply box", async () => {
    setup();
    picker.open();
    await settle();
    key("ArrowRight");
    expect(selectedIndex()).toBe(1);
    key("Enter");
    await settle();
    expect(clipboard.images).toHaveLength(1);
    expect(clipboard.images[0]?.type).toBe("image/png");
    expect(sent).toContainEqual(expect.objectContaining({ type: "gonnakeepthis/picker-used", id: "id1", action: "copied", shownRank: 2 }));
    expect(picker.isOpen).toBe(false);
    expect(document.activeElement?.id).toBe("reply");
    expect(shadow.querySelector(".toast")?.textContent).toMatch(/^Copied/);
  });

  it("offers download or link, and no still copy, for an animation", async () => {
    setup();
    picker.open();
    await settle();
    key("ArrowRight");
    key("ArrowRight");
    key("Enter");
    await settle();
    expect(clipboard.images).toHaveLength(0);
    expect((shadow.querySelector(".actions") as HTMLElement).hidden).toBe(false);
    key("ArrowRight"); // Download -> Copy link
    key("Enter");
    await settle();
    expect(clipboard.texts).toEqual(["https://i.redd.it/2.gif"]);
    expect(picker.isOpen).toBe(false);
  });

  it("never copies a made GIF's source as its link", async () => {
    const plain = ITEMS[2]!;
    // Cut in the GIF maker: its source fields are the whole video it came from.
    ITEMS[2] = item(2, { mimeType: "image/gif", animated: true, originalMediaUrl: "https://v.redd.it/a/CMAF_720.mp4", made: "cut", link: undefined });
    try {
      setup();
      picker.open();
      await settle();
      key("ArrowRight");
      key("ArrowRight");
      expect(shadow.querySelector(".hint")!.textContent).not.toContain("link");
      key("Enter");
      await settle();
      const [, copyLink] = [...shadow.querySelectorAll<HTMLButtonElement>(".actions button")];
      expect(copyLink!.hidden).toBe(true);
      key("ArrowRight"); // stays on Download: there is no Copy link
      key("Escape");
      key("Enter", { altKey: true });
      await settle();
      expect(clipboard.texts).toEqual([]);
      expect(shadow.querySelector(".status")!.textContent).toContain("no web link");
    } finally {
      ITEMS[2] = plain;
    }
  });

  it("downloads on Shift+Enter and copies the link on Alt+Enter", async () => {
    setup();
    picker.open();
    await settle();
    key("Enter", { shiftKey: true });
    await settle();
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "x.gif");
    picker.open();
    await settle();
    key("Enter", { altKey: true });
    await settle();
    expect(clipboard.texts).toEqual(["https://i.redd.it/0.png"]);
  });

  it("follows the shared key map: Shift+Enter downloads, Ctrl+C copies even where the box would take it", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const }));
    setup(undefined, { site: "web", findComposer: () => ({ element: reply, anchor: reply, insertable: true }), insertIntoComposer });
    picker.open();
    await settle();
    // One key in the footer; holding ⇧ shows what it does; ⋯ lists them all.
    expect(shadow.querySelector(".hint")!.textContent).toMatch(/^↵Send$/);
    key("Shift", { shiftKey: true });
    expect(shadow.querySelector(".hint")!.textContent).toMatch(/Download$/);
    input().dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true, composed: true }));
    expect(shadow.querySelector(".hint")!.textContent).toMatch(/^↵Send$/);
    (shadow.querySelector(".more") as HTMLButtonElement).click();
    expect(shadow.querySelector(".pop[aria-label='Actions']")!.textContent).toMatch(/Send.*Copy.*Download/);
    key("Escape");
    expect(picker.isOpen).toBe(true);
    key("d", { ctrlKey: true });
    await settle();
    expect(download).not.toHaveBeenCalled();
    key("Enter", { shiftKey: true });
    await settle();
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "x.gif");
    picker.open();
    await settle();
    key("c", { ctrlKey: true });
    await settle();
    expect(insertIntoComposer).not.toHaveBeenCalled();
    expect(clipboard.images).toHaveLength(1);
  });

  it("closes on Escape and keeps keys away from the page", async () => {
    setup();
    const pageKeys = vi.fn();
    document.addEventListener("keydown", pageKeys);
    picker.open();
    await settle();
    key("j");
    key("Escape");
    expect(pageKeys).not.toHaveBeenCalled();
    expect(picker.isOpen).toBe(false);
    expect(document.activeElement?.id).toBe("reply");
    document.removeEventListener("keydown", pageKeys);
  });

  it("inserts into an insertable composer instead of copying", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const }));
    setup({
      site: "test",
      matches: [],
      findMedia: () => [],
      candidateFor: () => undefined,
      resolve: async () => Promise.reject(new Error("unused")),
      findComposer: () => ({ element: reply, anchor: reply, insertable: true }),
      insertIntoComposer,
    });
    picker.open();
    await settle();
    key("Enter");
    await settle();
    expect(insertIntoComposer).toHaveBeenCalledWith(expect.any(Blob), expect.objectContaining({ insertable: true }));
    expect(clipboard.images).toHaveLength(0);
    expect(shadow.querySelector(".toast")?.textContent).toBe("In the reply box");
  });

  it("tries any other text box through the fallback, and copies when it does not take the picture", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "unsupported" as const, reason: "no" }));
    setup(undefined, { site: "web", findComposer: () => ({ element: reply, anchor: reply, insertable: true }), insertIntoComposer });
    picker.open();
    await settle();
    expect(shadow.querySelector(".hint")?.textContent).toContain("Send");
    key("Enter");
    await settle();
    expect(insertIntoComposer).toHaveBeenCalled();
    expect(clipboard.images).toHaveLength(1);
    expect(sent).toContainEqual(expect.objectContaining({ type: "gonnakeepthis/picker-used", site: "web", action: "copied" }));
  });

  it("inserts a GIF where the box takes it, instead of offering the download menu", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const, confirmed: true }));
    setup(undefined, { site: "discord", findComposer: () => ({ element: reply, anchor: reply, insertable: true }), insertIntoComposer });
    picker.open();
    await settle();
    key("ArrowRight");
    key("ArrowRight");
    key("Enter");
    await settle();
    expect(insertIntoComposer).toHaveBeenCalledWith(expect.any(Blob), expect.anything());
    expect(shadow.querySelector(".toast")?.textContent).toBe("In the reply box");
  });

  it("sends a GIF as a short video where the site would make it still, and says so before the pick", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async (_file: Blob) => ({ status: "inserted" as const, confirmed: false }));
    setup(undefined, { site: "whatsapp", sends: { name: "WhatsApp", gif: "still" }, findComposer: () => ({ element: reply, anchor: reply, insertable: true }), insertIntoComposer });
    picker.open();
    await settle();
    key("ArrowRight");
    key("ArrowRight");
    expect(shadow.querySelector(".hint")?.textContent).toContain("Send as video");
    expect(shadow.querySelector(".hint")?.textContent).toContain("WhatsApp turns pasted GIFs still");
    key("Enter");
    await settle();
    expect(sent).toContainEqual({ type: "gonnakeepthis/picker-file", id: "id2", as: "video" });
    expect(insertIntoComposer.mock.calls[0]![0].type).toBe("video/mp4");
    expect(shadow.querySelector(".toast")?.textContent).toBe("In the reply box, as a video");
  });

  it("says before the pick that a box which takes no GIFs gets its link, and never tries to insert it", async () => {
    const reply = document.getElementById("reply")!;
    const insertIntoComposer = vi.fn(async () => ({ status: "inserted" as const, confirmed: true }));
    setup(undefined, { site: "reddit", findComposer: () => ({ element: reply, anchor: reply, insertable: true, accepts: ["image/png", "image/jpeg"] }), insertIntoComposer });
    picker.open();
    await settle();
    key("ArrowRight");
    key("ArrowRight");
    expect(shadow.querySelector(".hint")?.textContent).toContain("No GIFs here, so its link goes instead.");
    key("Enter");
    await settle();
    expect(insertIntoComposer).not.toHaveBeenCalled();
    expect(shadow.querySelector(".toast")?.textContent).toMatch(/^Link copied/);
  });

  it("plays the selected or hovered animated tile and puts the still back when it moves on", async () => {
    setup();
    picker.open();
    await settle();
    const gif = () => tiles()[2]!.querySelector("img")!;
    // Item 0 is selected but still: nothing is asked for.
    await new Promise((r) => setTimeout(r, 250));
    expect(sent.some((r) => r.type === "gonnakeepthis/picker-file")).toBe(false);
    key("ArrowRight");
    key("ArrowRight");
    await new Promise((r) => setTimeout(r, 250));
    expect(sent).toContainEqual({ type: "gonnakeepthis/picker-file", id: "id2", as: "preview" });
    expect(gif().src).toMatch(/^data:image\/gif;base64,/);
    key("ArrowRight");
    expect(gif().src).toBe("data:image/webp;base64,AAAA");
    // Hover wins over the selection, and a second visit is served from memory.
    tiles()[2]!.dispatchEvent(new Event("pointerenter"));
    // Swapped once decoded, so never a moment without a picture.
    await vi.waitFor(() => expect(gif().src).toMatch(/^data:image\/gif;base64,/));
    tiles()[2]!.dispatchEvent(new Event("pointerleave"));
    expect(gif().src).toBe("data:image/webp;base64,AAAA");
    expect(sent.filter((r) => r.type === "gonnakeepthis/picker-file")).toHaveLength(1);
  });

  it("keeps stills when the system asks for reduced motion", async () => {
    setup();
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: q.includes("reduce") }) as MediaQueryList);
    picker.open();
    await settle();
    key("ArrowRight");
    key("ArrowRight");
    await new Promise((r) => setTimeout(r, 250));
    expect(sent.some((r) => r.type === "gonnakeepthis/picker-file")).toBe(false);
  });

  it("lets a playing GIF tile be dragged out as the whole file, and counts the drop", async () => {
    setup();
    picker.open();
    await settle();
    const gif = tiles()[2] as HTMLElement;
    expect(gif.draggable).toBe(true);
    expect((tiles()[0] as HTMLElement).draggable).not.toBe(true);
    const drag = (type: string, dropEffect = "copy") => {
      const added: File[] = [];
      const data: Record<string, string> = {};
      const dt = {
        effectAllowed: "",
        dropEffect,
        files: [],
        items: { clear: vi.fn(), add: (f: File) => void added.push(f) },
        setData: (k: string, v: string) => void (data[k] = v),
        setDragImage: vi.fn(),
      };
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: dt });
      gif.dispatchEvent(e);
      return { e, added, data };
    };
    // Not loaded yet: the drag is refused with a word why.
    expect(drag("dragstart").e.defaultPrevented).toBe(true);
    gif.dispatchEvent(new Event("pointerenter"));
    await new Promise((r) => setTimeout(r, 400));
    const { e, added, data } = drag("dragstart");
    expect(e.defaultPrevented).toBe(false);
    expect(added).toHaveLength(1);
    expect(added[0]!.name).toBe("x.gif");
    expect(added[0]!.type).toBe("image/gif");
    expect(data["DownloadURL"]).toMatch(/^image\/gif:x\.gif:data:image\/gif;base64,/);
    drag("dragend");
    await settle();
    expect(sent).toContainEqual(expect.objectContaining({ type: "gonnakeepthis/picker-used", id: "id2", action: "dragged" }));
  });
});

