/**
 * Hover cards: one component in three sizes for the whole product, in place
 * of the browser's own tooltips (slow, tiny, unstyled, no keys, no links).
 *
 *   tip   [title] or [data-tip]: a name and its key ("Copy (C)" shows C in a cap)
 *   help  [data-help] (+ [data-help-title]): what a thing is, in a sentence or two
 *   card  [data-card]: whatever the page draws for it (a picture's view, facts, keys)
 *
 * Rules: a card holds what explains a thing, never
 * what you need to choose it. It opens beside what it explains, never over
 * it; after half a second the first time, then at once while you move between
 * neighbours. It follows keyboard focus and the picker's arrow-key selection
 * too. Esc puts it away (and still does what Esc does there). Never on touch.
 *
 * Plain DOM, no React and no extension APIs: the in-page picker (a closed
 * shadow root on other sites) uses it as the extension pages do.
 */

export type CardKind = "tip" | "help" | "card";

export interface CardBody {
  kind: CardKind;
  node: Node;
  /** Place the card beside this box instead of the anchor's own (the picker's panel). */
  beside?: Element;
}

export interface HoverCards {
  /** Shows the card for `anchor` (keyboard: the picker's selection), after the usual wait unless warm. */
  show(anchor: Element, opts?: { now?: boolean }): void;
  hide(): void;
  readonly anchor: Element | undefined;
  destroy(): void;
}

export interface HoverCardOptions {
  /** Where to listen: the page, or the picker's shadow root. */
  root: Document | ShadowRoot;
  /** Where the card element lives. */
  layer: Node;
  /** Draws a [data-card] element's card; undefined: none. */
  card?: (el: Element) => CardBody | undefined;
  /** The first card's wait, ms. */
  delay?: number;
  doc?: Document;
}

const SELECTOR = "[data-card],[data-help],[data-tip],[title]";
/** A key in brackets at the end of a tip: "Copy (C)", "Download (Shift+↵)". */
const KEY_RE = /^(.*?)\s*\(((?:[⌘⇧⌥⌃]|Ctrl\+|Shift\+|Alt\+|Cmd\+)*(?:[A-Z0-9?/↵⌫]|Del|Esc|Tab|Space|Enter|Home|End|PgUp|PgDn|F\d{1,2}))\)(.*)$/s;

/** A tip's words and the key it names, if it ends in one. */
export function parseTip(text: string): { words: string; key?: string } {
  const m = KEY_RE.exec(text.trim());
  if (!m) return { words: text.trim() };
  const rest = m[3]!.replace(/^\.\s*/, ". ").trim();
  return { words: `${m[1]!.trim()}${rest && rest !== "." ? (rest.startsWith(".") ? rest : ` ${rest}`) : ""}`, key: m[2]! };
}

/** Where a card goes: right of `box`, else left, else below; tips below, else above. Clamped to the window. */
export function placeCard(
  kind: CardKind,
  anchor: { left: number; right: number; top: number; bottom: number },
  box: { left: number; right: number; top: number; bottom: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
  gap = 8,
): { left: number; top: number } {
  const clampX = (x: number) => Math.round(Math.min(Math.max(8, x), view.width - size.width - 8));
  const clampY = (y: number) => Math.round(Math.min(Math.max(8, y), view.height - size.height - 8));
  if (kind === "tip") {
    const x = (anchor.left + anchor.right) / 2 - size.width / 2;
    const below = anchor.bottom + 6;
    const y = below + size.height + 8 <= view.height ? below : anchor.top - 6 - size.height;
    return { left: clampX(x), top: clampY(y) };
  }
  if (box.right + gap + size.width + 8 <= view.width) return { left: Math.round(box.right + gap), top: clampY(anchor.top) };
  if (box.left - gap - size.width >= 8) return { left: Math.round(box.left - gap - size.width), top: clampY(anchor.top) };
  const below = anchor.bottom + gap;
  return { left: clampX(anchor.left), top: clampY(below + size.height + 8 <= view.height ? below : anchor.top - gap - size.height) };
}

const isTouch = (e: Event) => (e as PointerEvent).pointerType === "touch";
/** Duck-typed: in a Firefox content script the page's own Element and Node are not ours. */
const isElement = (t: unknown): t is Element => !!t && typeof (t as Element).closest === "function";
const isNode = (t: unknown): t is Node => !!t && typeof (t as Node).nodeType === "number";

export function hoverCards(opts: HoverCardOptions): HoverCards {
  const doc: Document = opts.doc ?? (opts.root.nodeType === 9 ? (opts.root as Document) : (opts.root as ShadowRoot).ownerDocument);
  const win = doc.defaultView ?? window;
  const delay = opts.delay ?? 500;
  const el = doc.createElement("div");
  el.className = "gk-hc";
  el.setAttribute("role", "tooltip");
  el.id = `gk-hc-${Math.random().toString(36).slice(2, 8)}`;
  el.hidden = true;
  opts.layer.appendChild(el);

  let anchor: Element | undefined;
  /** What opened it: a card focus opened goes when focus moves on. */
  let by: "pointer" | "keyboard" = "pointer";
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Until when the next card opens at once (moving between neighbours). */
  let warmUntil = 0;

  /** The browser's own tooltip would show too: its words move to data-tip. */
  const adopt = (target: Element) => {
    const title = target.getAttribute("title");
    if (title) {
      target.setAttribute("data-tip", title);
      target.removeAttribute("title");
      if (!target.hasAttribute("aria-label") && !target.textContent?.trim()) target.setAttribute("aria-label", parseTip(title).words);
    }
  };

  const bodyFor = (target: Element): CardBody | undefined => {
    if (target.hasAttribute("data-card")) return opts.card?.(target);
    const help = target.getAttribute("data-help");
    if (help) {
      const frag = doc.createDocumentFragment();
      const title = target.getAttribute("data-help-title");
      if (title) {
        const h = doc.createElement("h3");
        h.textContent = title;
        frag.append(h);
      }
      for (const line of help.split("\n")) {
        const p = doc.createElement("p");
        p.textContent = line;
        frag.append(p);
      }
      return { kind: "help", node: frag };
    }
    const tip = target.getAttribute("data-tip");
    if (!tip) return undefined;
    const { words, key } = parseTip(tip);
    const frag = doc.createDocumentFragment();
    const span = doc.createElement("span");
    span.textContent = words;
    frag.append(span);
    if (key) {
      const k = doc.createElement("kbd");
      k.className = "gk-hc-key";
      k.textContent = key;
      frag.append(k);
    }
    return { kind: "tip", node: frag };
  };

  let beside: Element | undefined;
  let watch: ReturnType<typeof setInterval> | undefined;
  const draw = (target: Element) => {
    const body = bodyFor(target);
    if (!body || !target.isConnected) return hideNow();
    if (anchor && anchor !== target && anchor.getAttribute("aria-describedby") === el.id) anchor.removeAttribute("aria-describedby");
    el.textContent = "";
    el.dataset.kind = body.kind;
    el.append(body.node);
    el.hidden = false;
    anchor = target;
    beside = body.beside;
    target.setAttribute("aria-describedby", el.id);
    position(false);
    // While shown: gone with its anchor (removed, hidden, re-rendered), and kept beside it if the page moves.
    clearInterval(watch);
    watch = setInterval(() => position(), 250);
  };
  /** Puts the card beside its anchor; hides it once the anchor has left the window. */
  const position = (check = true) => {
    if (!anchor || el.hidden) return;
    const a = anchor.getBoundingClientRect();
    if (check && (!anchor.isConnected || a.bottom < 0 || a.top > win.innerHeight || (a.width === 0 && a.height === 0))) return hideNow();
    const b = (beside ?? anchor).getBoundingClientRect();
    const { left, top } = placeCard(el.dataset.kind as CardKind, a, b, { width: el.offsetWidth, height: el.offsetHeight }, { width: win.innerWidth, height: win.innerHeight });
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };

  const hideNow = () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (!el.hidden) warmUntil = Date.now() + 400;
    el.hidden = true;
    el.textContent = "";
    delete el.dataset.kind;
    clearInterval(watch);
    if (anchor?.getAttribute("aria-describedby") === el.id) anchor.removeAttribute("aria-describedby");
    anchor = undefined;
    beside = undefined;
  };

  const open = (target: Element, how: "pointer" | "keyboard", now = false) => {
    clearTimeout(closeTimer);
    clearTimeout(openTimer);
    if (target === anchor && !el.hidden) return;
    by = how;
    if (now || !el.hidden || Date.now() < warmUntil) draw(target);
    else openTimer = setTimeout(() => draw(target), delay);
  };
  const closeSoon = () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    // A moment's grace: crossing a gap between neighbours keeps it warm without a flicker.
    closeTimer = setTimeout(hideNow, 80);
  };

  const targetOf = (e: Event): Element | undefined => {
    const t = e.target;
    if (!isElement(t)) return undefined;
    if (el.contains(t)) return undefined;
    return t.closest(SELECTOR) ?? undefined;
  };

  const onOver = (e: Event) => {
    if (isTouch(e)) return;
    const target = targetOf(e);
    if (!target) return anchor ? closeSoon() : clearTimeout(openTimer);
    adopt(target);
    open(target, "pointer");
  };
  const onOut = (e: Event) => {
    const to = (e as PointerEvent).relatedTarget;
    if (isNode(to) && anchor && anchor.contains(to)) return;
    if (anchor || openTimer) closeSoon();
  };
  const onFocus = (e: Event) => {
    const target = targetOf(e);
    if (!target) return;
    adopt(target);
    // Only for the keyboard: a click focuses too, and its tip would follow the click around.
    if (!target.matches(":focus-visible")) return;
    open(target, "keyboard");
  };
  const onBlur = () => {
    if (by === "keyboard") hideNow();
  };
  const onKey = (e: Event) => {
    const k = e as KeyboardEvent;
    if (k.key !== "Escape" || el.hidden) return;
    // Esc puts the card away and still does the page's own thing: a card is
    // not a layer (ui/layers.ts), so it never costs an extra press to close a
    // dialog or step back, however long focus rested before it.
    hideNow();
  };
  const onPress = () => hideNow();
  // Leaving the window or the tab: nothing stays behind.
  const onAway = () => hideNow();
  // A list that scrolls under a resting pointer moves the card with its picture.
  const onScroll = () => position();

  const root = opts.root as unknown as EventTarget;
  root.addEventListener("pointerover", onOver);
  root.addEventListener("pointerout", onOut);
  root.addEventListener("focusin", onFocus);
  root.addEventListener("focusout", onBlur);
  root.addEventListener("keydown", onKey, true);
  root.addEventListener("pointerdown", onPress, true);
  win.addEventListener("scroll", onScroll, { capture: true, passive: true });
  win.addEventListener("blur", onAway);
  doc.addEventListener("visibilitychange", onAway);

  return {
    show(target: Element, o: { now?: boolean } = {}) {
      adopt(target);
      open(target, "keyboard", o.now);
    },
    hide: hideNow,
    get anchor() {
      return el.hidden ? undefined : anchor;
    },
    destroy() {
      hideNow();
      root.removeEventListener("pointerover", onOver);
      root.removeEventListener("pointerout", onOut);
      root.removeEventListener("focusin", onFocus);
      root.removeEventListener("focusout", onBlur);
      root.removeEventListener("keydown", onKey, true);
      root.removeEventListener("pointerdown", onPress, true);
      win.removeEventListener("scroll", onScroll, true);
      win.removeEventListener("blur", onAway);
      doc.removeEventListener("visibilitychange", onAway);
      el.remove();
    },
  };
}

let installed: HoverCards | undefined;
const cardDrawers = new Map<string, (el: Element) => CardBody | undefined>();

/**
 * Extension pages: one set of hover cards for the whole page. Every title
 * becomes a tip from here on. Pages that draw cards register a drawer for
 * their [data-card="<name>:..."] elements with `drawCards`.
 */
export function installHoverCards(doc: Document = document): HoverCards {
  installed ??= hoverCards({
    root: doc,
    layer: doc.body ?? doc.documentElement,
    doc,
    card: (el) => {
      const name = (el.getAttribute("data-card") ?? "").split(":")[0]!;
      return cardDrawers.get(name)?.(el);
    },
  });
  return installed;
}

/** Registers how a page draws its [data-card="<name>:…"] cards; returns the way to take it back. */
export function drawCards(name: string, draw: (el: Element) => CardBody | undefined): () => void {
  cardDrawers.set(name, draw);
  return () => {
    if (cardDrawers.get(name) === draw) cardDrawers.delete(name);
  };
}

/** The page's hover cards, if installed (to follow a keyboard selection). */
export const pageCards = () => installed;
