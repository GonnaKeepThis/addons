import { followLook } from "../ui/look/look";

const stops = new WeakMap<Element, () => void>();

/**
 * The element our page UI lives in. An update or reload of the extension
 * leaves the old copy's elements in open pages with nothing behind them: a
 * button stuck where it last was, no longer following anything. A new copy
 * takes its place, so there is only ever one, and it is alive.
 */
export function pageHost(doc: Document, tag: string): HTMLElement {
  for (const old of doc.querySelectorAll(tag)) {
    stops.get(old)?.();
    old.remove();
  }
  const host = doc.createElement(tag);
  // Reddit hides custom elements that are not registered (:not(:defined)),
  // and page styles on the host beat :host rules, so the reset is inline.
  host.style.setProperty("all", "initial", "important");
  host.style.setProperty("visibility", "visible", "important");
  // Day or Night, as the Look setting says, live (tokens.css reads :host([data-theme])).
  stops.set(host, followLook(host));
  return host;
}
