// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installEnterSubmits } from "./enter";

const press = (el: Element, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};

describe("Enter submits", () => {
  let off: () => void = () => undefined;
  afterEach(() => {
    off();
    document.body.innerHTML = "";
  });

  it("presses the step's primary button, else the sheet's", () => {
    off = installEnterSubmits();
    document.body.innerHTML = `
      <div class="sheet">
        <div class="step"><input id="phrase" type="password"></div>
        <button class="gk-btn primary" id="make">Make a link code</button>
        <div class="step"><input id="name"><button class="primary" id="own">Save</button></div>
      </div>`;
    const make = vi.fn();
    const own = vi.fn();
    document.getElementById("make")!.addEventListener("click", make);
    document.getElementById("own")!.addEventListener("click", own);
    press(document.getElementById("phrase")!);
    expect(make).toHaveBeenCalledOnce();
    press(document.getElementById("name")!);
    expect(own).toHaveBeenCalledOnce();
  });

  it("leaves disabled buttons, search boxes, forms, handled keys and Shift+Enter alone", () => {
    off = installEnterSubmits();
    document.body.innerHTML = `
      <section>
        <input id="search" type="search"><input id="plain"><input id="checked" type="checkbox">
        <form><input id="inform"></form>
        <button class="primary" id="go" disabled>Go</button>
      </section>`;
    const go = vi.fn();
    document.getElementById("go")!.addEventListener("click", go);
    for (const id of ["search", "plain", "checked", "inform"]) press(document.getElementById(id)!);
    (document.getElementById("go") as HTMLButtonElement).disabled = false;
    press(document.getElementById("plain")!, { shiftKey: true });
    const handled = document.getElementById("plain")!;
    handled.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
    press(handled);
    expect(go).not.toHaveBeenCalled();
    press(document.getElementById("plain")!);
    expect(go).toHaveBeenCalledOnce();
  });
});
