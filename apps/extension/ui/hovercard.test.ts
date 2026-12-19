// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { type HoverCards, hoverCards, parseTip, placeCard } from "./hovercard";
import { factRows, pictureCard } from "./picture-card";

describe("parseTip", () => {
  it("takes the key out of a tip that ends in one", () => {
    expect(parseTip("Copy (C)")).toEqual({ words: "Copy", key: "C" });
    expect(parseTip("Unkeep (Del). You can undo it.")).toEqual({ words: "Unkeep. You can undo it.", key: "Del" });
    expect(parseTip("Download (Shift+↵)")).toEqual({ words: "Download", key: "Shift+↵" });
    expect(parseTip("Search (⌘K)")).toEqual({ words: "Search", key: "⌘K" });
  });
  it("leaves words in brackets alone", () => {
    expect(parseTip("Keep in my library")).toEqual({ words: "Keep in my library" });
    expect(parseTip("Sync (on two devices)")).toEqual({ words: "Sync (on two devices)" });
  });
});

describe("placeCard", () => {
  const view = { width: 1000, height: 800 };
  const size = { width: 240, height: 300 };
  it("puts a card right of the box, else left, never over it", () => {
    const box = { left: 100, right: 500, top: 100, bottom: 600 };
    const anchor = { left: 120, right: 200, top: 150, bottom: 230 };
    expect(placeCard("card", anchor, box, size, view)).toEqual({ left: 508, top: 150 });
    const wide = { left: 400, right: 900, top: 100, bottom: 600 };
    expect(placeCard("card", anchor, wide, size, view)).toEqual({ left: 152, top: 150 });
  });
  it("keeps it inside the window", () => {
    const box = { left: 100, right: 500, top: 100, bottom: 790 };
    const anchor = { left: 120, right: 200, top: 700, bottom: 780 };
    expect(placeCard("card", anchor, box, size, view).top).toBe(800 - 300 - 8);
  });
  it("puts a tip centred below, else above", () => {
    const anchor = { left: 100, right: 140, top: 100, bottom: 120 };
    expect(placeCard("tip", anchor, anchor, { width: 60, height: 24 }, view)).toEqual({ left: 90, top: 126 });
    const low = { left: 100, right: 140, top: 770, bottom: 790 };
    expect(placeCard("tip", low, low, { width: 60, height: 24 }, view).top).toBe(770 - 6 - 24);
  });
});

describe("picture card", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  it("says kind, size, where from, when kept and how often used", () => {
    const rows = factRows(
      { mimeType: "image/gif", animated: true, bytes: 1_300_000, width: 480, height: 270, durationMs: 3200, place: "r/funny", keptAt: "2026-12-06T12:00:00Z", uses: 3, lastUsedAt: "2026-12-09T10:00:00Z" },
      now,
    );
    expect(rows).toEqual([
      ["Kind", "GIF · 3.2 s · 1.2 MB"],
      ["From", "r/funny"],
      ["Kept", "3 days ago"],
      ["Used", "3 times · last 2 h ago"],
    ]);
    expect(factRows({ mimeType: "image/png", animated: false, made: "edit", uses: 0 }, now)).toEqual([
      ["Kind", "Still"],
      ["From", "AI edit, made here"],
      ["Used", "not yet"],
    ]);
  });
  it("draws view, title, facts, tags, links and keys", () => {
    let ran = 0;
    const frag = pictureCard(document, {
      title: "this is fine",
      view: { src: "data:image/png;base64,AAAA" },
      facts: { mimeType: "image/png", animated: false },
      tags: ["fire", "calm"],
      links: [{ text: "3 from this post", run: () => ran++ }],
      keys: [{ word: "Copy", key: "C" }],
    });
    const box = document.createElement("div");
    box.append(frag);
    expect(box.querySelector("img")!.getAttribute("src")).toContain("data:image/png");
    expect(box.querySelector("h3")!.textContent).toBe("this is fine");
    expect(box.querySelector(".gk-hc-tags")!.textContent).toBe("#fire  #calm");
    box.querySelector<HTMLButtonElement>(".gk-hc-link")!.click();
    expect(ran).toBe(1);
    expect(box.querySelector(".gk-hc-keys")!.textContent).toBe("CopyC");
  });
});

describe("hover cards", () => {
  let cards: HoverCards | undefined;
  afterEach(() => {
    cards?.destroy();
    document.body.innerHTML = "";
  });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const over = (t: Element) => t.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
  const card = () => document.querySelector<HTMLElement>(".gk-hc")!;

  it("turns a title into a tip with its key, after a wait, then at once between neighbours", async () => {
    document.body.innerHTML = `<button id="a" title="Copy (C)"></button><button id="b" title="Favourite (F)"></button>`;
    cards = hoverCards({ root: document, layer: document.body, delay: 40 });
    const a = document.getElementById("a")!;
    over(a);
    expect(a.hasAttribute("title")).toBe(false); // no browser tooltip on top
    expect(a.getAttribute("aria-label")).toBe("Copy");
    expect(card().hidden).toBe(true);
    await wait(60);
    expect(card().hidden).toBe(false);
    expect(card().dataset.kind).toBe("tip");
    expect(card().querySelector("kbd")!.textContent).toBe("C");
    over(document.getElementById("b")!);
    expect(card().textContent).toBe("FavouriteF");
  });

  it("leaves nothing behind: hidden clears its kind, and a card whose anchor is gone goes too", async () => {
    document.body.innerHTML = `<button id="a" title="Copy (C)"></button>`;
    cards = hoverCards({ root: document, layer: document.body, delay: 10 });
    const a = document.getElementById("a")!;
    cards.show(a, { now: true });
    expect(card().dataset.kind).toBe("tip");
    cards.hide();
    expect(card().hidden).toBe(true);
    expect(card().dataset.kind).toBeUndefined(); // no kind, no box: nothing for a style to draw
    cards.show(a, { now: true });
    a.remove();
    await wait(300);
    expect(card().hidden).toBe(true);
  });

  it("never opens on touch", async () => {
    document.body.innerHTML = `<button id="a" title="Copy (C)"></button>`;
    cards = hoverCards({ root: document, layer: document.body, delay: 10 });
    document.getElementById("a")!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }));
    await wait(30);
    expect(card().hidden).toBe(true);
  });

  it("draws help with its title; Esc puts it away and still reaches the page (a card is not a layer)", async () => {
    document.body.innerHTML = `<h2 id="h" data-help-title="Recent" data-help="What you sent last.\nNewest first.">Recent</h2>`;
    cards = hoverCards({ root: document, layer: document.body, delay: 10 });
    let pageSaw = 0;
    document.addEventListener("keydown", () => pageSaw++);
    cards.show(document.getElementById("h")!, { now: true });
    expect(card().dataset.kind).toBe("help");
    expect([...card().querySelectorAll("p")].map((p) => p.textContent)).toEqual(["What you sent last.", "Newest first."]);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(card().hidden).toBe(true);
    expect(pageSaw).toBe(1);
  });
});
