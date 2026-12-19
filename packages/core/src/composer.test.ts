// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { deepActiveElement, genericComposer, isEditable } from "./composer";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("composer detection", () => {
  it("finds a focused textarea", () => {
    document.body.innerHTML = `<textarea id="t"></textarea>`;
    const t = document.getElementById("t") as HTMLTextAreaElement;
    t.focus();
    expect(genericComposer(document)).toEqual({ element: t, anchor: t, insertable: false });
  });

  it("looks through shadow roots", () => {
    const host = document.createElement("x-editor");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<div contenteditable="true" id="e">hi</div>`;
    const inner = shadow.getElementById("e") as HTMLElement;
    inner.focus();
    expect(deepActiveElement(document)).toBe(inner);
    expect(genericComposer(document)?.element).toBe(inner);
  });

  it("ignores buttons, checkboxes and read-only fields", () => {
    document.body.innerHTML = `<button id="b">x</button><input id="c" type="checkbox"><textarea id="r" readonly></textarea><input id="i" type="search">`;
    expect(isEditable(document.getElementById("b"))).toBe(false);
    expect(isEditable(document.getElementById("c"))).toBe(false);
    expect(isEditable(document.getElementById("r"))).toBe(false);
    expect(isEditable(document.getElementById("i"))).toBe(true);
    (document.getElementById("b") as HTMLButtonElement).focus();
    expect(genericComposer(document)).toBeUndefined();
  });
});
