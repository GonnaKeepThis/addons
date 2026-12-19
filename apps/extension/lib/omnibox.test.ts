import { describe as group, expect, it } from "vitest";
import { describe, ITEM_PREFIX, libraryUrl } from "./omnibox";

const api = { runtime: { getURL: (p: string) => `ext://id${p}`, getManifest: () => ({ manifest_version: 3 }) } };

group("omnibox", () => {
  it("marks the typed words and escapes the rest for Chrome", () => {
    expect(describe({ title: "This is <fine>", place: "r/funny", tags: ["denial"], animated: false }, "fine", true)).toBe(
      "This is &lt;<match>fine</match>&gt; <dim>· r/funny · denial</dim>",
    );
    expect(describe({ tags: ["sarcasm", "doubt"], animated: true }, "x", false)).toBe("sarcasm, doubt · GIF");
  });
  it("opens an item or a search in the library", () => {
    expect(libraryUrl(api, `${ITEM_PREFIX}abc`)).toBe("ext://id/library.html?item=abc");
    expect(libraryUrl(api, " this is fine ")).toBe("ext://id/library.html?q=this%20is%20fine");
    expect(libraryUrl(api, "")).toBe("ext://id/library.html");
  });
});
