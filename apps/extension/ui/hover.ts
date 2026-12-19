/**
 * Calls `onLeave` once the pointer is no longer over `el`, also where the
 * browser sends no pointerleave: the element was re-rendered or removed under
 * the pointer, the page scrolled it away, the pointer left the window, or the
 * window lost focus. Hover-held things (a playing card, a held toast) use it
 * beside their own pointerleave, so nothing keeps playing or stays held after
 * the pointer has gone. Returns the call that stops watching.
 */
export function watchLeave(el: Element, onLeave: () => void): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  let done = false;
  const leave = () => {
    if (done) return;
    stop();
    onLeave();
  };
  // pointerover fires on whatever the pointer comes over next, even when el itself is gone.
  // The event's path holds el when the pointer is anywhere inside it, its own shadow roots included.
  // (An element inside a closed shadow root is not in a path seen from the document: watch its host instead.)
  const over = (e: Event) => {
    if (!el.isConnected || !e.composedPath().includes(el)) leave();
  };
  const out = (e: MouseEvent) => {
    if (!e.relatedTarget) leave();
  };
  const scrolled = () => {
    if (!el.isConnected || !el.matches(":hover")) leave();
  };
  doc.addEventListener("pointerover", over, true);
  doc.addEventListener("mouseout", out, true);
  doc.addEventListener("scroll", scrolled, { capture: true, passive: true });
  win?.addEventListener("blur", leave);
  function stop() {
    done = true;
    doc.removeEventListener("pointerover", over, true);
    doc.removeEventListener("mouseout", out, true);
    doc.removeEventListener("scroll", scrolled, true);
    win?.removeEventListener("blur", leave);
  }
  return stop;
}
