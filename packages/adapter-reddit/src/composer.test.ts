// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { acceptedImageTypes, findComposer, insertIntoComposer } from "./composer";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("findComposer", () => {
  it("anchors to the composer wrapper around a shadow-DOM editor", () => {
    document.body.innerHTML = `<shreddit-comment thingid="t1_a"><div id="t1_a-comment-rtjson-content"> the  parent
 comment </div><comment-composer-host id="host"></comment-composer-host></shreddit-comment>`;
    const host = document.getElementById("host")!;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<div><div contenteditable="true" id="editor"></div></div>`;
    const editor = shadow.getElementById("editor") as HTMLElement;
    editor.focus();
    const composer = findComposer(document);
    expect(composer?.element).toBe(editor);
    expect(composer?.anchor).toBe(host);
    expect(composer?.insertable).toBe(false);
    expect(composer?.replyTo).toBe("the parent comment");
  });

  it("falls back to the editable element", () => {
    document.body.innerHTML = `<textarea id="t"></textarea>`;
    const t = document.getElementById("t") as HTMLTextAreaElement;
    t.focus();
    expect(findComposer(document)?.anchor).toBe(t);
  });

  it("returns nothing when focus is not in a text field", () => {
    document.body.innerHTML = `<a href="#" id="l">x</a>`;
    (document.getElementById("l") as HTMLElement).focus();
    expect(findComposer(document)).toBeUndefined();
  });
});

/**
 * The logged-in reply box as recorded on 2026-11-27: a light-DOM Lexical
 * editor slotted into shreddit-composer, the image button two shadow roots
 * down, its file input listing what the community takes.
 */
function redditComposer(accept: string | undefined, hidden = false) {
  document.body.innerHTML = `<shreddit-post post-title="I was in charge of decorating the pie."></shreddit-post>
    <comment-composer-host><shreddit-composer id="composer"><div slot="rte" contenteditable="true" role="textbox" data-lexical-editor="true" id="editor"><p><br></p></div></shreddit-composer></comment-composer-host>`;
  const composer = document.getElementById("composer")!;
  const rte = composer.attachShadow({ mode: "open" }).appendChild(document.createElement("reddit-rte"));
  const button = rte.attachShadow({ mode: "open" }).appendChild(document.createElement("rte-toolbar-button-image"));
  if (hidden) button.style.display = "none";
  if (accept !== undefined) {
    const input = button.attachShadow({ mode: "open" }).appendChild(document.createElement("input"));
    input.type = "file";
    input.accept = accept;
  }
  const editor = document.getElementById("editor")!;
  editor.focus();
  return { composer, editor };
}

describe("Reddit's logged-in reply box", () => {
  it("is insertable where the community takes pictures, and anchors to the whole composer", () => {
    const { composer, editor } = redditComposer("image/jpeg, image/png, image/webp");
    const found = findComposer(document);
    expect(found?.element).toBe(editor);
    expect(found?.anchor).toBe(composer);
    expect(found?.insertable).toBe(true);
    expect(found?.replyTo).toBe("I was in charge of decorating the pie.");
    expect(acceptedImageTypes(composer)).toEqual(["image/jpeg", "image/png", "image/webp"]);
  });

  it("is not insertable where the image button is hidden (r/AskReddit)", () => {
    redditComposer(undefined, true);
    expect(findComposer(document)?.insertable).toBe(false);
  });

  it("refuses a type the community does not take, and says which it takes", async () => {
    redditComposer("image/gif");
    const result = await insertIntoComposer(new Blob([new Uint8Array([1])], { type: "image/png" }), findComposer(document), 50);
    expect(result).toEqual({ status: "unsupported", reason: "this community takes only GIF pictures" });
  });

  it("pastes the file and waits for Reddit to show it in the draft", async () => {
    const { editor } = redditComposer("image/jpeg, image/png, image/webp");
    const pasted: string[] = [];
    // Stands in for Reddit's paste handler, which uploads the file and adds an rte-image.
    editor.addEventListener("paste", (e) => {
      const file = (e as ClipboardEvent).clipboardData?.files[0];
      if (file) pasted.push(`${file.name} ${file.type}`);
      editor.prepend(document.createElement("rte-image"));
    });
    const result = await insertIntoComposer(new Blob([new Uint8Array([1])], { type: "image/png" }), findComposer(document), 500);
    expect(result).toEqual({ status: "inserted", confirmed: true });
    expect(pasted).toEqual(["reaction.png image/png"]);
  });
});
