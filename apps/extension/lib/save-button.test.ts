// @vitest-environment happy-dom
import { redditAdapter } from "@gonnakeepthis/adapter-reddit";
import type { MediaCandidate, ResolvedCandidate, SiteAdapter } from "@gonnakeepthis/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SaveRequest, SaveResponse } from "./messages";
import { mountSaveButton } from "./save-button";
import { moment } from "../ui/copy";

const resolved: ResolvedCandidate = {
  source: { site: "reddit", permalink: "https://www.reddit.com/r/a/comments/p1/x/", originalMediaUrl: "https://i.redd.it/a.png", nsfw: false },
  context: { replies: [] },
};

const adapter: SiteAdapter = { ...redditAdapter, resolve: async () => resolved };

let unmount: () => void = () => {};
afterEach(() => unmount());

function setup(send: (r: SaveRequest) => Promise<SaveResponse>, isKept?: (c: MediaCandidate) => Promise<string | undefined>) {
  document.body.innerHTML = `
    <shreddit-comment thingid="t1_c1" permalink="/r/a/comments/p1/comment/c1/">
      <img id="media" src="https://preview.redd.it/a.png?width=300" width="300" height="200">
    </shreddit-comment>
    <p id="text">just text</p>`;
  unmount = mountSaveButton(adapter, send, isKept ? { isKept } : {}).unmount;
  const button = document.querySelector("gonnakeepthis-save")!.shadowRoot!.querySelector("button")!;
  return { button };
}

const hover = (el: Element) => el.dispatchEvent(new Event("pointerover", { bubbles: true, composed: true }));
const leave = (el: Element) => el.dispatchEvent(new Event("pointerout", { bubbles: true, composed: true }));

describe("mountSaveButton", () => {
  it("shows over media and not over text", () => {
    const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }));
    hover(document.getElementById("text")!);
    expect(button.parentElement!.style.display).not.toBe("block");
    hover(document.getElementById("media")!);
    expect(button.parentElement!.style.display).toBe("block");
    expect(button.textContent).toBe("Keep");
  });

  it("sends the resolved candidate and shows the outcome", async () => {
    const send = vi.fn(async (): Promise<SaveResponse> => ({ ok: true, status: "duplicate", id: "x" }));
    const { button } = setup(send);
    hover(document.getElementById("media")!);
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe("In your library"));
    expect(send).toHaveBeenCalledWith({ type: "gonnakeepthis/save", ...resolved, seenUrl: "https://preview.redd.it/a.png?width=300", via: "button" });
  });

  it("with Shift the button says so, keeps the picture marked not for AI, and stamps it", async () => {
    const send = vi.fn(async (r: SaveRequest): Promise<SaveResponse> => ({ ok: true, status: "saved", id: "x", ...(r.notForAi ? { notForAi: true } : {}) }));
    const { button } = setup(send);
    hover(document.getElementById("media")!);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true }));
    expect(button.textContent).toBe("Keep, not for AI");
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", shiftKey: false, bubbles: true }));
    expect(button.textContent).toBe("Keep");
    button.dispatchEvent(new MouseEvent("click", { shiftKey: true, bubbles: true }));
    await vi.waitFor(() => expect(button.textContent).toBe("Kept · not for AI"));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ notForAi: true }));
  });

  it("a plain click never sends the mark", async () => {
    const send = vi.fn(async (_r: SaveRequest): Promise<SaveResponse> => ({ ok: true, status: "saved", id: "x" }));
    const { button } = setup(send);
    hover(document.getElementById("media")!);
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe(moment("kept")));
    expect(send.mock.calls[0]![0]).not.toHaveProperty("notForAi");
  });

  it("keeps the Kept stamp while the pointer rests on the picture, and lets it go once it leaves", async () => {
    vi.useFakeTimers();
    try {
      const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }));
      const media = document.getElementById("media")!;
      media.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, x: 0, y: 0, toJSON() {} }) as DOMRect;
      const move = (x: number, y: number) => {
        const e = new Event("pointermove", { bubbles: true, composed: true });
        Object.assign(e, { clientX: x, clientY: y });
        media.dispatchEvent(e);
      };
      hover(media);
      move(150, 100);
      button.click();
      await vi.waitFor(() => expect(button.textContent).toBe(moment("kept")));
      await vi.advanceTimersByTimeAsync(2000);
      expect(button.parentElement!.style.display).toBe("block");
      // Out of the picture: it goes.
      move(600, 600);
      leave(media);
      await vi.advanceTimersByTimeAsync(400);
      expect(button.parentElement!.style.display).toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets the Kept stamp go when the pointer is seen elsewhere, even if the browser never said it left", async () => {
    vi.useFakeTimers();
    try {
      const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }));
      const media = document.getElementById("media")!;
      media.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, x: 0, y: 0, toJSON() {} }) as DOMRect;
      const move = (on: Element, x: number, y: number) => {
        const e = new Event("pointermove", { bubbles: true, composed: true });
        Object.assign(e, { clientX: x, clientY: y });
        on.dispatchEvent(e);
      };
      hover(media);
      move(media, 150, 100);
      button.click();
      await vi.waitFor(() => expect(button.textContent).toBe(moment("kept")));
      // Rested on it past the stamp's own wait.
      await vi.advanceTimersByTimeAsync(2000);
      expect(button.parentElement!.style.display).toBe("block");
      // No pointerout: only a move seen over the page, away from the picture.
      move(document.documentElement, 600, 600);
      await vi.advanceTimersByTimeAsync(400);
      expect(button.parentElement!.style.display).toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a failure with its reason", async () => {
    const { button } = setup(async () => ({ ok: false, error: "download failed with HTTP 403" }));
    hover(document.getElementById("media")!);
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe("Failed"));
    expect(button.title).toBe("Download failed with HTTP 403.");
  });

  it("keeps its host visible on pages that hide unregistered custom elements", () => {
    setup(async () => ({ ok: true, status: "saved", id: "x" }));
    const host = document.querySelector("gonnakeepthis-save") as HTMLElement;
    expect(host.style.getPropertyValue("visibility")).toBe("visible");
    expect(host.style.getPropertyPriority("visibility")).toBe("important");
  });

  it("shows over a GIF player when the pointer is on the player's shadow video", () => {
    const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }));
    document.querySelector("shreddit-comment")!.insertAdjacentHTML(
      "beforeend",
      '<shreddit-player gif="" src="https://preview.redd.it/g.gif?width=300&format=mp4&s=x"></shreddit-player>',
    );
    const player = document.querySelector("shreddit-player")!;
    const video = player.attachShadow({ mode: "open" }).appendChild(document.createElement("video"));
    hover(video);
    expect(button.parentElement!.style.display).toBe("block");
  });

  describe("Kept state", () => {
    it("shows Kept over a picture the library already has", async () => {
      const isKept = vi.fn(async () => "abc");
      const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }), isKept);
      hover(document.getElementById("media")!);
      await vi.waitFor(() => expect(button.textContent).toBe("Kept"));
      expect(button.dataset.state).toBe("kept");
      expect(isKept).toHaveBeenCalledWith(expect.objectContaining({ url: "https://preview.redd.it/a.png?width=300" }));
    });

    it("stays Keep over a picture that is not kept", async () => {
      const isKept = vi.fn(async () => undefined);
      const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }), isKept);
      hover(document.getElementById("media")!);
      await vi.waitFor(() => expect(isKept).toHaveBeenCalled());
      await Promise.resolve();
      expect(button.textContent).toBe("Keep");
    });

    // The reported bug: keep, move away, come back, and the sticker said Keep again.
    it("shows Kept when the pointer comes back after keeping, even before the library answers", async () => {
      vi.useFakeTimers();
      try {
        let answer: (id: string | undefined) => void = () => {};
        const isKept = vi.fn(() => new Promise<string | undefined>((r) => (answer = r)));
        const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }), isKept);
        const media = document.getElementById("media")!;
        hover(media);
        answer(undefined);
        button.click();
        await vi.waitFor(() => expect(button.textContent).toBe(moment("kept")));
        leave(media);
        await vi.advanceTimersByTimeAsync(2000);
        expect(button.parentElement!.style.display).toBe("none");
        hover(media);
        expect(button.textContent).toBe("Kept");
        // The worker confirms; nothing flips back.
        answer("x");
        await vi.advanceTimersByTimeAsync(0);
        expect(button.textContent).toBe("Kept");
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows Kept on a node the site redrew with the same picture", async () => {
      const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }), async (c) => (c.url.includes("/a.png") ? "x" : undefined));
      document.querySelector("shreddit-comment")!.innerHTML = '<img id="media" src="https://preview.redd.it/a.png?width=640" width="300" height="200">';
      hover(document.getElementById("media")!);
      await vi.waitFor(() => expect(button.textContent).toBe("Kept"));
    });

    it("drops a late answer about a picture the pointer already left", async () => {
      let first: (id: string | undefined) => void = () => {};
      const isKept = vi.fn((c: MediaCandidate) => (c.url.includes("/a.png") ? new Promise<string | undefined>((r) => (first = r)) : Promise.resolve(undefined)));
      const { button } = setup(async () => ({ ok: true, status: "saved", id: "x" }), isKept);
      document.querySelector("shreddit-comment")!.insertAdjacentHTML("beforeend", '<img id="other" src="https://preview.redd.it/b.png?width=300" width="300" height="200">');
      hover(document.getElementById("media")!);
      hover(document.getElementById("other")!);
      first("x");
      await new Promise((r) => setTimeout(r, 0));
      expect(button.textContent).toBe("Keep");
    });
  });
});
