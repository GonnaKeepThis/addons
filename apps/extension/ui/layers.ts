import { type RefObject, useEffect, useRef } from "react";

/**
 * Stacked dismissable layers (drawers, dialogs, sheets) for the extension
 * pages, so every one of them behaves the same way:
 *
 * - Escape closes the innermost layer only. A control inside it that has
 *   something of its own to cancel (a typed tag, an open confirmation) calls
 *   preventDefault on the key and the layer stays open.
 * - Tab and Shift+Tab stay inside the innermost modal layer.
 * - Focus moves into the layer when it opens and goes back where it came
 *   from (or wherever `returnFocus` says) when it closes.
 * - The page behind a modal layer does not scroll.
 *
 * A layer's `onEscape` may refuse to close, e.g. to ask first.
 */
interface Layer {
  root: RefObject<HTMLElement | null>;
  onEscape: () => void;
  modal: boolean;
}

const stack: Layer[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.hidden && !el.closest("[hidden], [inert]") && (el.offsetParent !== null || el === document.activeElement),
  );
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("keydown", (e) => {
    const top = stack[stack.length - 1];
    if (!top || e.isComposing) return;
    if (e.key === "Escape") {
      if (e.defaultPrevented) return;
      e.preventDefault();
      top.onEscape();
    } else if (e.key === "Tab" && top.modal) {
      const root = top.root.current;
      if (!root) return;
      const items = focusables(root);
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!first || !last) {
        e.preventDefault();
        root.focus();
      } else if (!root.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
  // Focus that escapes a modal layer some other way (a click on the backdrop,
  // a script) is brought back.
  document.addEventListener("focusin", (e) => {
    const top = stack[stack.length - 1];
    const root = top?.root.current;
    if (top?.modal && root && e.target instanceof Node && !root.contains(e.target) && !insideLaterLayer(e.target)) root.focus();
  });
}

/** Toasts sit outside every layer but stay usable (their Undo button). */
const insideLaterLayer = (node: Node) => node instanceof Element && !!node.closest("[data-gk-layer-free]");

function lockScroll() {
  const modal = stack.some((l) => l.modal);
  document.documentElement.classList.toggle("gk-locked", modal);
}

export interface LayerOptions {
  onEscape: () => void;
  /** Traps focus and locks page scroll. Default true. */
  modal?: boolean;
  /** What gets focus on open; defaults to the root itself. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes on close; defaults to whatever had it before opening. */
  returnFocus?: () => HTMLElement | null | undefined;
}

/** Registers the element in `root` as a layer while the component is mounted. */
export function useLayer(root: RefObject<HTMLElement | null>, options: LayerOptions): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    listen();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer: Layer = { root, onEscape: () => latest.current.onEscape(), modal: latest.current.modal ?? true };
    stack.push(layer);
    lockScroll();
    const target = latest.current.initialFocus?.current ?? root.current;
    target?.focus({ preventScroll: true });
    return () => {
      const i = stack.indexOf(layer);
      if (i >= 0) stack.splice(i, 1);
      lockScroll();
      // Only hand focus back when it was inside the closing layer (or lost),
      // not when the user already clicked somewhere else.
      const active = document.activeElement;
      const lost = !active || active === document.body || !active.isConnected || root.current?.contains(active);
      if (!lost) return;
      const back = latest.current.returnFocus?.() ?? opener;
      // After React has finished removing the layer, and only if nothing
      // (a shortcut, a click) has put focus somewhere meanwhile.
      requestAnimationFrame(() => {
        const now = document.activeElement;
        const stillLost = !now || now === document.body || !now.isConnected;
        if (stillLost && back?.isConnected) {
          back.focus({ preventScroll: true });
          back.scrollIntoView?.({ block: "nearest" });
        }
      });
    };
  }, []);
}

/** True while any layer is open: page-wide shortcuts stay out of the way. */
export const hasOpenLayer = () => stack.length > 0;

/** Whether a key press is someone typing, so single-letter shortcuts must not fire. */
export function isTyping(e: KeyboardEvent | { target: EventTarget | null }): boolean {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return false;
  return t instanceof HTMLInputElement
    ? !["checkbox", "radio", "button", "submit", "range", "color"].includes(t.type)
    : t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable;
}

/**
 * Props for a dialog's backdrop: a click closes only when it both started and
 * ended on the backdrop, so selecting text in the dialog and letting go
 * outside it does not close it.
 */
export function backdropProps(onClose: () => void) {
  return {
    onPointerDown: (e: { target: EventTarget; currentTarget: HTMLElement }) => {
      e.currentTarget.dataset.downOnBackdrop = String(e.target === e.currentTarget);
    },
    onClick: (e: { target: EventTarget; currentTarget: HTMLElement }) => {
      const down = e.currentTarget.dataset.downOnBackdrop !== "false";
      delete e.currentTarget.dataset.downOnBackdrop;
      if (down && e.target === e.currentTarget) onClose();
    },
  };
}
