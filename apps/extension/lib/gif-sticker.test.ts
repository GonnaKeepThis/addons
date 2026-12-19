// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountGifSticker, postUrlFor } from "./gif-sticker";

let unmount: () => void = () => {};
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

const rect = (top: number) => ({ left: 100, top, right: 500, bottom: top + 300, width: 400, height: 300, x: 100, y: top, toJSON() {} }) as DOMRect;

function setup() {
  document.body.innerHTML = `<shreddit-post permalink="/r/a/comments/p1/x/"><shreddit-player id="p" src="https://v.redd.it/abc/HLSPlaylist.m3u8"></shreddit-player></shreddit-post><p id="text">title</p>`;
  const player = document.getElementById("p")!;
  let top = 100;
  player.getBoundingClientRect = () => rect(top);
  unmount = mountGifSticker(() => undefined);
  const button = () => document.querySelector("gonnakeepthis-gif")!.shadowRoot!.querySelector("button")!;
  return { player, button, moveTo: (t: number) => (top = t) };
}

const pointerAt = (el: Element, x: number, y: number) => {
  const e = new Event("pointermove", { bubbles: true, composed: true }) as PointerEvent;
  Object.assign(e, { clientX: x, clientY: y });
  el.dispatchEvent(e);
};

describe("GIF sticker", () => {
  it("opens a comment's video, not the post's", () => {
    const where = { href: "https://www.reddit.com/r/a/comments/p1/x/", origin: "https://www.reddit.com" };
    document.body.innerHTML = `<shreddit-comment thingid="t1_c"><shreddit-player id="c" src="https://v.redd.it/link/p1/asset/own9/HLSPlaylist.m3u8"></shreddit-player></shreddit-comment>
      <shreddit-post permalink="/r/a/comments/p1/x/"><shreddit-player id="p" src="https://v.redd.it/post1/HLSPlaylist.m3u8"></shreddit-player></shreddit-post>`;
    expect(postUrlFor(document.getElementById("c")!, where)).toBe("https://v.redd.it/own9");
    expect(postUrlFor(document.getElementById("p")!, where)).toBe("https://www.reddit.com/r/a/comments/p1/x/");
  });

  it("is only ever one, also when a copy left behind by an update is still in the page", () => {
    const stale = document.createElement("gonnakeepthis-gif");
    document.documentElement.append(stale);
    setup();
    expect(document.querySelectorAll("gonnakeepthis-gif")).toHaveLength(1);
    expect(stale.isConnected).toBe(false);
  });

  it("follows its video while scrolling, and goes once the pointer is no longer over it", () => {
    vi.useFakeTimers();
    const { player, button, moveTo } = setup();
    pointerAt(player, 200, 200);
    player.dispatchEvent(new Event("pointerover", { bubbles: true, composed: true }));
    expect(button().style.display).toBe("block");
    expect(button().style.top).toBe("110px");
    // The page scrolls under a still pointer: still over the video, the sticker moves with it.
    moveTo(50);
    dispatchEvent(new Event("scroll"));
    expect(button().style.top).toBe("60px");
    vi.advanceTimersByTime(400);
    expect(button().style.display).toBe("block");
    // Scrolled on until the pointer is over the title: no pointerover comes, the sticker goes anyway.
    moveTo(-150);
    dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(400);
    expect(button().style.display).toBe("none");
  });
});
