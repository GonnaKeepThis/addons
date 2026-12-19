// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { watchLeave } from "./hover";

const over = (target: Element) => target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));

describe("watchLeave", () => {
  it("leaves when the pointer comes over something outside, not inside", () => {
    document.body.innerHTML = `<div id="card"><img id="pic"></div><div id="other"></div>`;
    const onLeave = vi.fn();
    watchLeave(document.getElementById("card")!, onLeave);
    over(document.getElementById("pic")!);
    expect(onLeave).not.toHaveBeenCalled();
    over(document.getElementById("other")!);
    expect(onLeave).toHaveBeenCalledTimes(1);
    over(document.getElementById("other")!);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("leaves when the element was removed under the pointer, whatever the pointer is over next", () => {
    document.body.innerHTML = `<div id="card"><img id="pic"></div>`;
    const card = document.getElementById("card")!;
    const onLeave = vi.fn();
    watchLeave(card, onLeave);
    card.remove();
    over(document.body);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("stays while the pointer is inside the element's shadow root, and leaves outside it", () => {
    document.body.innerHTML = `<div id="host"></div><div id="other"></div>`;
    const host = document.getElementById("host")!;
    const inner = host.attachShadow({ mode: "open" }).appendChild(document.createElement("button"));
    const onLeave = vi.fn();
    watchLeave(host, onLeave);
    over(inner);
    expect(onLeave).not.toHaveBeenCalled();
    over(document.getElementById("other")!);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("leaves when the window loses focus, and not after stop", () => {
    document.body.innerHTML = `<div id="card"></div><div id="other"></div>`;
    const onLeave = vi.fn();
    const stop = watchLeave(document.getElementById("card")!, onLeave);
    window.dispatchEvent(new Event("blur"));
    expect(onLeave).toHaveBeenCalledTimes(1);
    const again = vi.fn();
    watchLeave(document.getElementById("card")!, again)();
    over(document.getElementById("other")!);
    expect(again).not.toHaveBeenCalled();
    stop();
  });
});
