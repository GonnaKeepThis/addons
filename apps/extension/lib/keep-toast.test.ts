// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { showKeepToast } from "./keep-toast";

const act = () => document.querySelector("gonnakeepthis-toast")!.shadowRoot!.querySelector<HTMLButtonElement>(".act")!;

describe("Kept! sticker", () => {
  it("offers Show, which goes to the item just kept", () => {
    const open = vi.fn();
    showKeepToast({ kind: "saved", id: "abc" }, document, open);
    expect(act().hidden).toBe(false);
    expect(act().textContent).toBe("Show");
    act().click();
    expect(open).toHaveBeenCalledWith("abc");
  });

  it("has no button when there is nowhere to go", () => {
    showKeepToast({ kind: "error", message: "nope" }, document, vi.fn());
    expect(act().hidden).toBe(true);
  });
});
