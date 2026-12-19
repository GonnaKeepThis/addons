// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { findComposer, insertIntoComposer } from "./composer";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Bluesky's reply dialog", () => {
  const page = `
    <div data-testid="feedItem-by-a"><div data-testid="postText">a post in the feed behind</div></div>
    <div role="dialog">
      <div data-testid="postText">the post being answered</div>
      <div><div class="ProseMirror" contenteditable="true" id="box"></div></div>
      <div class="gallery"></div>
    </div>`;

  it("answers the post in the dialog, not the feed behind it", () => {
    document.body.innerHTML = page;
    document.getElementById("box")!.focus();
    const c = findComposer(document)!;
    expect(c.insertable).toBe(true);
    expect(c.replyTo).toBe("the post being answered");
  });

  it("pastes the picture and sees Bluesky's preview", async () => {
    document.body.innerHTML = page;
    const box = document.getElementById("box")!;
    box.focus();
    box.addEventListener("paste", (e) => {
      e.preventDefault();
      document.querySelector(".gallery")!.append(document.createElement("img"));
    });
    const result = await insertIntoComposer(new Blob(["x"], { type: "image/png" }), findComposer(document));
    expect(result).toEqual({ status: "inserted", confirmed: true });
  });
});
