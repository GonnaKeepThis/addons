import { asFile, type Composer, deepActiveElement, dispatchFilePaste, type InsertResult, isEditable, prepareFile } from "@gonnakeepthis/core";
import { ownerOf } from "./dom";

/**
 * The reply box on new Reddit, as seen logged in (docs/m1-reddit-findings.md,
 * "Logged-in verification"): a `shreddit-composer` whose editor is a Lexical
 * `div[slot=rte][contenteditable][data-lexical-editor]` in the light DOM.
 * The toolbar lives in the shadow roots `shreddit-composer > reddit-rte`, and
 * its image button (`rte-toolbar-button-image`) holds a file input whose
 * `accept` lists what the community takes: JPEG, PNG and WebP in r/pics,
 * only GIF in r/gifs, and in communities without pictures (r/AskReddit) the
 * button is hidden and has no input.
 */
const COMPOSER_HOSTS = ["shreddit-composer", "comment-composer-host", "faceplate-form"].join(", ");

function composedParent(node: Node): Element | null {
  if (node.parentElement) return node.parentElement;
  return (node.getRootNode() as Partial<ShadowRoot>).host ?? null;
}

function closestComposed(element: Element, selector: string): Element | undefined {
  for (let current: Element | null = element; current; current = composedParent(current)) {
    if (current.matches(selector)) return current;
  }
  return undefined;
}

/** The picture types this reply box accepts, or [] when the community takes none. */
export function acceptedImageTypes(composerHost: Element): string[] {
  const button = composerHost.shadowRoot?.querySelector("reddit-rte")?.shadowRoot?.querySelector("rte-toolbar-button-image");
  if (!button) return [];
  const view = button.ownerDocument.defaultView;
  if (view && view.getComputedStyle(button).display === "none") return [];
  const input = button.shadowRoot?.querySelector<HTMLInputElement>("input[type=file]") ?? button.querySelector<HTMLInputElement>("input[type=file]");
  return (input?.accept ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

/** The reply box the user is typing in, if focus is in one. */
export function findComposer(doc: Document): Composer | undefined {
  const element = deepActiveElement(doc);
  if (!isEditable(element)) return undefined;
  const host = closestComposed(element, "shreddit-composer");
  const anchor = closestComposed(element, COMPOSER_HOSTS) ?? element;
  const accepts = host ? acceptedImageTypes(host) : [];
  const insertable = Boolean(host && element.hasAttribute("data-lexical-editor") && accepts.length > 0);
  const replyTo = replyTarget(element);
  return { element, anchor, insertable, ...(insertable ? { accepts } : {}), ...(replyTo ? { replyTo } : {}) };
}

/**
 * Puts a picture into the reply box as Reddit's own paste does: a paste
 * event carrying the file. Reddit uploads it for the draft and shows it in
 * the editor (an `rte-image`). Nothing is posted; the user still decides.
 */
export async function insertIntoComposer(file: Blob, composer?: Composer, timeoutMs = 4000): Promise<InsertResult> {
  const editor = composer?.element;
  const host = editor && closestComposed(editor, "shreddit-composer");
  if (!editor || !host) return { status: "unsupported", reason: "no Reddit reply box has focus" };
  const accepted = acceptedImageTypes(host);
  if (accepted.length === 0) return { status: "unsupported", reason: "this community does not take pictures in comments" };
  if (!accepted.includes(file.type)) {
    return { status: "unsupported", reason: `this community takes only ${accepted.map((t) => t.replace("image/", "").toUpperCase()).join(", ")} pictures` };
  }
  const doc = editor.ownerDocument;
  const before = editor.querySelectorAll("rte-image").length;
  const pageFile = await prepareFile(asFile(file), doc.defaultView);
  (editor as HTMLElement).focus();
  // Reddit's editor takes a working paste without calling preventDefault; only the rte-image tells.
  const taken = dispatchFilePaste(editor, pageFile);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (editor.querySelectorAll("rte-image").length > before) return { status: "inserted", confirmed: true };
    await new Promise((resolve) => doc.defaultView?.setTimeout(resolve, 100) ?? setTimeout(resolve, 100));
  }
  return { status: "unsupported", reason: taken ? "Reddit's reply box got the paste but showed no picture" : "Reddit's reply box ignored the paste" };
}

/**
 * What the reply box answers: the comment it sits in (Reddit nests the reply
 * box inside the comment being answered), else the post title.
 */
function replyTarget(element: Element): string | undefined {
  const owner = ownerOf(element);
  if (!owner) return element.ownerDocument.querySelector("shreddit-post")?.getAttribute("post-title") ?? undefined;
  if (owner.tagName.toLowerCase() === "shreddit-post") return owner.getAttribute("post-title") ?? undefined;
  const id = owner.getAttribute("thingid");
  const text = id ? owner.querySelector(`[id="${id}-comment-rtjson-content"]`)?.textContent : undefined;
  return text?.replace(/\s+/g, " ").trim() || undefined;
}
