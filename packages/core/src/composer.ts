import type { Composer } from "./adapter";

const TEXT_INPUTS = new Set(["", "text", "search", "url", "email"]);

/** The focused element, looking inside open shadow roots. */
export function deepActiveElement(doc: Document): Element | null {
  let el: Element | null = doc.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** Whether the user can type into the element: a textarea, a text input or rich-text editor. */
export function isEditable(el: Element | null): el is HTMLElement {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === "textarea") return !(el as HTMLTextAreaElement).readOnly && !(el as HTMLTextAreaElement).disabled;
  if (tag === "input") {
    const input = el as HTMLInputElement;
    return TEXT_INPUTS.has((input.getAttribute("type") ?? "").toLowerCase()) && !input.readOnly && !input.disabled;
  }
  // isContentEditable covers inherited editing; the attribute check is for DOMs that lack it.
  if ((el as HTMLElement).isContentEditable) return true;
  const editable = el.closest("[contenteditable]")?.getAttribute("contenteditable");
  return editable !== undefined && editable !== null && editable !== "false";
}

/** Any site: the focused editable element, which also serves as the anchor. Nothing can be inserted. */
export function genericComposer(doc: Document): Composer | undefined {
  const el = deepActiveElement(doc);
  return isEditable(el) ? { element: el, anchor: el, insertable: false } : undefined;
}
