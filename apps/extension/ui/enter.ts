/**
 * Enter does the obvious thing everywhere: in a one-line field it presses
 * the primary button of the step, sheet or section the field sits in, the
 * way a real <form> would. Real forms, search boxes and fields with their
 * own Enter handling (they call preventDefault) are left alone, and so is
 * anything inside [data-enter="off"].
 */
const NOT_TEXT = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "color", "range", "image", "hidden", "search"]);
/** From the tightest to the widest place a field can belong to. */
const SCOPES = [".step", "[data-enter-scope]", ".sheet", "[role=dialog]", "dialog", "section", "aside", "main"];
const PRIMARY = "button.primary:not([disabled]), .gk-btn.primary:not([disabled]):not([aria-disabled=true])";

const visible = (b: HTMLElement) => (typeof b.checkVisibility === "function" ? b.checkVisibility() : true);

export function primaryFor(field: HTMLElement): HTMLElement | undefined {
  for (const scope of SCOPES) {
    const box = field.closest<HTMLElement>(scope);
    if (!box) continue;
    const buttons = [...box.querySelectorAll<HTMLElement>(PRIMARY)].filter(visible);
    if (!buttons.length) continue;
    // The first primary after the field (the step's own), else the last before it.
    const after = buttons.find((b) => field.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return after ?? buttons.at(-1);
  }
  return undefined;
}

export function installEnterSubmits(doc: Document = document): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    const field = e.target;
    if (!(field instanceof HTMLInputElement) || NOT_TEXT.has(field.type)) return;
    if (field.form || field.closest("[data-enter=off]")) return;
    const button = primaryFor(field);
    if (!button) return;
    e.preventDefault();
    button.click();
  };
  doc.addEventListener("keydown", onKey);
  return () => doc.removeEventListener("keydown", onKey);
}
