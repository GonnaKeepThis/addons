import type { MediaCandidate, SiteAdapter } from "@gonnakeepthis/core";
import { PAGE_ROOT } from "./page-root";
import TOKENS from "../ui/tokens.css?inline";
import type { SaveRequest, SaveResponse } from "./messages";
import { pageHost } from "./page-host";
import { moment } from "../ui/copy";
import { asSentence } from "./sentence";
import { pacedRedditFetch } from "./reddit-pace-page";
import { NOT_FOR_AI_TITLE } from "./keep-toast";

type Send = (request: SaveRequest) => Promise<SaveResponse>;

/** 100 MB, as the worker's own downloads (lib/save.ts MAX_DOWNLOAD_BYTES). */
const MAX_PAGE_BYTES = 100 * 1024 * 1024;

/**
 * The page's own copy of a file: a blob: address it decrypted, or a file
 * behind its login. Read here, in the page, and handed to the worker.
 */
export async function pageBytes(url: string): Promise<string> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`the page could not read the file (HTTP ${response.status})`);
  const blob = await response.blob();
  if (blob.size > MAX_PAGE_BYTES) throw new Error("too big to keep");
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("could not read the file"));
    reader.readAsDataURL(blob);
  });
}

export interface SaveButtonOptions {
  /**
   * Shows a little x on the sticker of a kept picture; clicking it takes the
   * picture back out of the library (the caller offers Undo). Resolves true
   * once it is out.
   */
  onUnkeep?: (id: string, candidate: MediaCandidate) => Promise<boolean>;
  /** The browser shortcut that keeps the focused picture, shown on the button when it appears for keyboard focus. */
  keyHint?: () => Promise<string | undefined>;
  /**
   * Whether the picture is in the library already: resolves to its id, or
   * undefined. Asked every time the button shows, so a picture kept earlier
   * (in another tab, before a reload, from the right-click menu) shows Kept.
   */
  isKept?: (candidate: MediaCandidate) => Promise<string | undefined>;
  doc?: Document;
}

// The look's tokens; the typefaces fall back to the system's (a web font in a
// shadow root would have to be declared on the host page).
const STYLE = `
${TOKENS}
:host { all: initial; }
.wrap { position: fixed; z-index: 2147483647; display: none; }
.keep {
  display: block; box-sizing: border-box;
  height: 30px; padding: 0 11px 0 9px; white-space: nowrap;
  font: 700 13px/26px var(--gk-font-facts); letter-spacing: 0.02em;
  color: var(--gk-on-act); background: var(--gk-act);
  border: var(--gk-bw) solid var(--gk-on-act); border-radius: var(--gk-r-pill); box-shadow: var(--gk-soft);
  cursor: pointer;
  transition: transform var(--gk-fast) var(--gk-out), opacity var(--gk-fast) var(--gk-out);
  animation: gk-in var(--gk-fast) var(--gk-out) both;
}
.keep:hover { outline: var(--gk-bw) solid var(--gk-act); outline-offset: 1px; }
.keep:active { transform: translateY(1px); }
.keep:focus-visible, .unkeep:focus-visible { outline: 2px solid var(--gk-act); outline-offset: 2px; }
.keep svg { width: 15px; height: 15px; margin-right: 5px; vertical-align: -3px; }
.keep[data-state="saving"] { opacity: 0.85; }
.keep[data-state="saving"] svg { animation: gk-spin 700ms linear infinite; }
/* Kept: the stamp. Night, a white cut-out label; day, red ink on the card. */
.keep:is([data-state="saved"], [data-state="duplicate"], [data-state="kept"]) {
  color: var(--gk-on-mark); background: var(--gk-mark); border-color: var(--gk-on-mark);
  transform: rotate(var(--gk-stamp-tilt));
}
:host([data-theme="day"]) .keep:is([data-state="saved"], [data-state="duplicate"], [data-state="kept"]) {
  color: var(--gk-mark); background: var(--gk-panel); border: 3px double var(--gk-mark);
}
.keep[data-state="saved"] { animation: gk-stamp var(--gk-fast) var(--gk-out) both; }
.keep[data-state="kept"] { animation: none; }
.keep[data-state="failed"] { background: var(--gk-warn); color: var(--gk-on-warn); border-color: var(--gk-on-warn); }
/* The little x on a kept picture's sticker: takes it back out of the library. A plain button. */
.unkeep {
  position: absolute; top: -10px; right: -10px; width: 22px; height: 22px; padding: 0; box-sizing: border-box;
  display: grid; place-items: center; cursor: pointer; color: var(--gk-ink); background: var(--gk-panel);
  border: var(--gk-bw) solid var(--gk-control-edge); border-radius: var(--gk-r-dot); opacity: 0;
  transition: opacity var(--gk-fast) var(--gk-out);
}
.unkeep svg { width: 10px; height: 10px; }
/* A bigger target than it looks. */
.unkeep::before { content: ""; position: absolute; inset: -7px; }
.wrap[data-compact] .keep { padding: 0 7px; }
.wrap[data-compact] .keep .label { display: none; }
.wrap[data-compact] .keep svg { margin-right: 0; }
.wrap:hover .unkeep, .unkeep:focus-visible { opacity: 1; }
.unkeep:hover { background: var(--gk-paper-2); }
.wrap:not([data-kept]) .unkeep, .wrap[data-busy] .unkeep { display: none; }
@keyframes gk-in { from { opacity: 0; } }
@keyframes gk-stamp { from { opacity: 0; transform: rotate(var(--gk-stamp-tilt)) scale(1.12); } }
@keyframes gk-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .keep, .keep svg, .unkeep { animation: none !important; transition: none; } }
`;

/** Posts and comments, on the sites with Keep buttons: the scope a focused control speaks for. */
const CARDS = "shreddit-post, shreddit-comment, article, [role='article'], [data-testid^='feedItem-'], [data-testid^='postThreadItem-']";

/** closest() that steps out of shadow roots: Reddit's controls live inside its components' shadows. */
function composedClosest(el: Element, selector: string): Element | undefined {
  let node: Node | null = el;
  while (node) {
    if (node instanceof Element && node.matches(selector)) return node;
    node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
  }
  return undefined;
}

const SVG_NS = "http://www.w3.org/2000/svg";
/** Icons per state, as path data on a 24px grid. */
const ICONS: Record<string, string> = {
  idle: "M6 3h12v18l-6-4-6 4zM12 7v6M9 10h6",
  saving: "M12 3a9 9 0 1 0 9 9",
  saved: "M5 12.5l4.5 4.5L19 7.5",
  duplicate: "M5 12.5l4.5 4.5L19 7.5",
  kept: "M5 12.5l4.5 4.5L19 7.5",
  failed: "M12 7v6M12 17h.01",
};

const LABELS = {
  idle: "Keep",
  saving: "Keeping…",
  saved: "Kept!",
  duplicate: "In your library",
  kept: "Kept",
  failed: "Failed",
} as const;
type State = keyof typeof LABELS;
/** With Shift held, the button says what the click will do: keep it, marked not for AI. */
const IDLE_NOT_FOR_AI = "Keep, not for AI";

/**
 * One floating "Keep" button for the whole page, shown over whichever media
 * the pointer is on. Event delegation means lazily loaded comments need no
 * observer, and the page's own DOM is never modified beyond one host element.
 */
export interface SaveButton {
  unmount(): void;
  /**
   * Keeps the picture the button is showing for, as a click would. For the
   * keyboard: the button appears when a picture (or something holding one)
   * gets keyboard focus, and the extension's shortcut calls this. Page keys
   * and focus order are left alone. False when the button is showing for nothing.
   */
  keepCurrent(): boolean;
  /** An Undo put `id` back: the picture at `url` shows Kept again. */
  setKept(id: string, url: string): void;
}

export function mountSaveButton(adapter: SiteAdapter, send: Send, options: SaveButtonOptions = {}): SaveButton {
  const doc = options.doc ?? document;
  const host = pageHost(doc, "gonnakeepthis-save");
  const shadow = host.attachShadow(PAGE_ROOT);
  const style = doc.createElement("style");
  style.textContent = STYLE;
  const wrap = doc.createElement("div");
  wrap.className = "wrap";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "keep";
  const icon = doc.createElementNS(SVG_NS, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "2.6", "stroke-linecap": "round", "stroke-linejoin": "round" }))
    path.setAttribute(k, v);
  icon.append(path);
  const label = doc.createElement("span");
  label.className = "label";
  button.append(icon, label);
  wrap.append(button);
  if (options.onUnkeep) {
    const x = doc.createElement("button");
    x.type = "button";
    x.className = "unkeep";
    const text = "Unkeep";
    x.title = text;
    x.setAttribute("aria-label", text);
    const xIcon = doc.createElementNS(SVG_NS, "svg");
    xIcon.setAttribute("viewBox", "0 0 24 24");
    xIcon.setAttribute("aria-hidden", "true");
    const xp = doc.createElementNS(SVG_NS, "path");
    for (const [k, v] of Object.entries({ d: "M6 6l12 12M18 6L6 18", fill: "none", stroke: "currentColor", "stroke-width": "4", "stroke-linecap": "round" }))
      xp.setAttribute(k, v);
    xIcon.append(xp);
    x.append(xIcon);
    x.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void unkeep();
    });
    wrap.append(x);
  }
  shadow.append(style, wrap);
  doc.documentElement.append(host);

  let current: MediaCandidate | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  /** Shown because of keyboard focus rather than the pointer. */
  let byFocus = false;
  let keyHint: string | undefined;
  /**
   * What this page learnt about addresses, so a second hover shows Kept at
   * once; the worker's answer still corrects it on every show.
   */
  const known = new Map<string, string | false>();
  /** The library id of the picture the button shows for, once known to be kept. */
  let keptId: string | undefined;
  /** Counts shows, so a late answer about an earlier picture is dropped. */
  let showing = 0;
  /** Shift is down: the next click keeps the picture marked not for AI. */
  let shift = false;
  /** The keep the stamp is showing for was marked as it was kept. */
  let markedNow = false;

  const setState = (state: State, title = "") => {
    button.dataset.state = state;
    if (state === "idle" || state === "failed") keptId = undefined;
    if (keptId && (state === "kept" || state === "saved" || state === "duplicate")) wrap.dataset.kept = "";
    else delete wrap.dataset.kept;
    // The kept line speaks in the look showing now, so it is read at the moment of keeping.
    const stamped = state === "saved" || state === "duplicate" || state === "kept";
    if (!stamped) markedNow = false;
    label.textContent =
      state === "idle" && shift ? IDLE_NOT_FOR_AI
      : state === "idle" && byFocus && keyHint ? `${LABELS.idle} · ${keyHint}`
      : stamped && markedNow ? NOT_FOR_AI_TITLE
      : state === "saved" ? moment("kept")
      : LABELS[state];
    path.setAttribute("d", ICONS[state] ?? ICONS.idle!);
    // The name stays when a small picture hides the label.
    button.setAttribute("aria-label", label.textContent);
    button.title = state === "failed" && title ? asSentence(title) : title;
  };

  const place = () => {
    if (!current) return;
    const rect = current.element.getBoundingClientRect();
    // On a small picture the sticker shrinks to its icon rather than spill over it.
    if (rect.width < 120 || rect.height < 60) wrap.dataset.compact = "";
    else delete wrap.dataset.compact;
    wrap.style.top = `${Math.max(rect.top + 8, 8)}px`;
    wrap.style.left = `${Math.max(rect.right - 8 - (button.offsetWidth || 64), 8)}px`;
  };

  const hide = () => {
    if (busy) return;
    wrap.style.display = "none";
    current = undefined;
    byFocus = false;
  };

  const show = (candidate: MediaCandidate, focus: boolean) => {
    current = candidate;
    byFocus = focus;
    markedNow = false;
    const what = candidate.video ? "Keep the whole video" : "Keep this picture";
    const idle = () => setState("idle", focus && keyHint ? `${what} (${keyHint})` : candidate.video ? what : "");
    const kept = (id: string) => {
      keptId = id;
      setState("kept", "Already in your library. Click to add this page to where it was found.");
    };
    const already = known.get(candidate.url);
    if (already) kept(already);
    else idle();
    wrap.style.display = "block";
    place();
    const ask = options.isKept;
    if (!ask) return;
    const ticket = ++showing;
    void ask(candidate)
      .then((id) => {
        known.set(candidate.url, id ?? false);
        // Only if the button is still showing, untouched, for this picture.
        if (ticket !== showing || busy || current !== candidate) return;
        if (button.dataset.state !== "idle" && button.dataset.state !== "kept") return;
        if (id) kept(id);
        else idle();
        place();
      })
      .catch(() => undefined);
  };

  const onOver = (event: Event) => {
    const target = event.composedPath()[0];
    if (target instanceof Node && wrap.contains(target)) {
      clearTimeout(hideTimer);
      return;
    }
    if (!(target instanceof Element)) return;
    const candidate = adapter.candidateFor(target);
    if (!candidate) return;
    clearTimeout(hideTimer);
    if (busy || (current?.element === candidate.element && !byFocus)) return;
    show(candidate, false);
  };

  /**
   * The picture a focused element stands for: the picture itself, the one
   * inside it (a link around an image), or the only one in its post or
   * comment (feed cards put the post link beside the image, not around it).
   * Never a guess between two pictures.
   */
  const candidateIn = (el: Element): MediaCandidate | undefined => {
    const own = adapter.candidateFor(el) ?? adapter.findMedia(el)[0];
    if (own) return own;
    const card = composedClosest(el, CARDS);
    const inCard = card ? adapter.findMedia(card) : [];
    return inCard.length === 1 ? inCard[0] : undefined;
  };

  const onFocusIn = (event: Event) => {
    const target = event.composedPath()[0];
    if (target instanceof Node && wrap.contains(target)) return void clearTimeout(hideTimer);
    if (!(target instanceof Element) || busy) return;
    // Keyboard focus only: a mouse click that focuses a link is already covered by hover.
    let keyboard = false;
    try {
      keyboard = target.matches(":focus-visible");
    } catch {
      keyboard = false;
    }
    const candidate = keyboard ? candidateIn(target) : undefined;
    if (candidate) {
      clearTimeout(hideTimer);
      show(candidate, true);
    } else if (byFocus) hide();
  };

  const onFocusOut = (event: FocusEvent) => {
    if (!byFocus || busy) return;
    const next = event.relatedTarget;
    if (next instanceof Node && wrap.contains(next)) return;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => byFocus && hide(), 100);
  };

  const onOut = (event: Event) => {
    const target = event.composedPath()[0];
    if (!current || !(target instanceof Element)) return;
    // The pointer may leave from inside the media, e.g. a player's shadow <video>.
    if (wrap.contains(target) || adapter.candidateFor(target)?.element === current.element) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hide, 250);
    }
  };

  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void keep("button", event.shiftKey);
  };

  /** Shift pressed or let go while the button shows: its words follow. */
  const onShift = (event: KeyboardEvent | PointerEvent) => {
    const down = event.shiftKey === true;
    if (down === shift) return;
    shift = down;
    if (!current || busy || button.dataset.state !== "idle") return;
    setState("idle", button.title);
    place();
  };

  const keep = async (via: "button" | "keyboard", notForAi = false) => {
    if (!current || busy) return;
    busy = true;
    wrap.dataset.busy = "";
    setState("saving");
    const seen = current.url;
    try {
      const { pageFile, ...resolved } = await adapter.resolve(current, { fetch: pacedRedditFetch() });
      const bytes = pageFile ? await pageBytes(pageFile) : undefined;
      const response = await send({
        type: "gonnakeepthis/save",
        ...resolved,
        ...(bytes ? { bytes } : {}),
        via,
        ...(seen && seen !== resolved.source.originalMediaUrl ? { seenUrl: seen } : {}),
        ...(notForAi ? { notForAi: true } : {}),
        ...(current.video ? { video: true } : {}),
      });
      if (response.ok) {
        known.set(seen, response.id);
        keptId = response.id;
        markedNow = response.notForAi === true;
      }
      if (response.ok && response.status === "saved") {
        setState("saved");
      } else if (response.ok)
        setState("duplicate", markedNow ? "Already in your library; now marked not for AI." : response.newContext ? "Already in your library; this thread was added to it." : "");
      else setState("failed", response.error);
    } catch (error) {
      setState("failed", error instanceof Error ? error.message : String(error));
    } finally {
      busy = false;
      delete wrap.dataset.busy;
      clearTimeout(hideTimer);
      // The stamp stays while the pointer rests on the picture or the sticker; it goes once it leaves.
      hideTimer = setTimeout(() => {
        if (!pointerOnIt()) hide();
      }, 1500);
    }
  };

  /** Where the pointer was last seen, to tell whether it still rests on what the sticker shows for. */
  let pointer: { x: number; y: number } | undefined;
  let strayTimer: ReturnType<typeof setTimeout> | undefined;
  const onPointerMove = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    // Shift may have gone down while another window had the keyboard.
    if (current) onShift(event);
    // The browser does not always say the pointer left (what it was over went away under it,
    // a toast, a player redrawing itself): a pointer seen off the picture and the sticker hides it too.
    if (!current || busy || byFocus || wrap.style.display === "none") return;
    // Off only when neither the box nor what is under the pointer says otherwise (an element drawn as
    // contents has no box; an overlay over a picture is not inside it).
    const path = event.composedPath();
    if (pointerOnIt() || path.includes(host) || path.includes(current.element)) {
      clearTimeout(strayTimer);
      strayTimer = undefined;
    } else
      strayTimer ??= setTimeout(() => {
        strayTimer = undefined;
        if (!pointerOnIt()) hide();
      }, 250);
  };
  const pointerOnIt = () => {
    if (!pointer || !current || byFocus) return false;
    const inside = (r: DOMRect) => pointer!.x >= r.left && pointer!.x <= r.right && pointer!.y >= r.top && pointer!.y <= r.bottom;
    return inside(current.element.getBoundingClientRect()) || inside(wrap.getBoundingClientRect());
  };

  /** The x: out of the library, back to a plain Keep sticker. */
  const unkeep = async () => {
    const id = keptId;
    const candidate = current;
    if (!id || !candidate || busy || !options.onUnkeep) return;
    busy = true;
    wrap.dataset.busy = "";
    let removed = false;
    try {
      removed = await options.onUnkeep(id, candidate);
    } catch {
      removed = false;
    } finally {
      busy = false;
      delete wrap.dataset.busy;
    }
    if (!removed) return;
    for (const [url, knownId] of known) if (knownId === id) known.set(url, false);
    if (current === candidate) {
      setState("idle");
      place();
    }
  };

  const onScroll = () => place();

  doc.addEventListener("pointerover", onOver, true);
  doc.addEventListener("pointerout", onOut, true);
  doc.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
  doc.addEventListener("focusin", onFocusIn, true);
  doc.addEventListener("focusout", onFocusOut as EventListener, true);
  void options
    .keyHint?.()
    .then((hint) => (keyHint = hint || undefined))
    .catch(() => undefined);
  doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
  // Listened to, never taken: the page gets every key as before.
  doc.addEventListener("keydown", onShift, { capture: true, passive: true });
  doc.addEventListener("keyup", onShift, { capture: true, passive: true });
  button.addEventListener("click", onClick);

  return {
    unmount() {
      doc.removeEventListener("pointerover", onOver, true);
      doc.removeEventListener("pointerout", onOut, true);
      doc.removeEventListener("pointermove", onPointerMove, true);
      doc.removeEventListener("focusin", onFocusIn, true);
      doc.removeEventListener("focusout", onFocusOut as EventListener, true);
      doc.removeEventListener("scroll", onScroll, true);
      doc.removeEventListener("keydown", onShift, true);
      doc.removeEventListener("keyup", onShift, true);
      clearTimeout(hideTimer);
      clearTimeout(strayTimer);
      host.remove();
    },
    setKept(id, url) {
      known.set(url, id);
      if (current && current.url === url && !busy && button.dataset.state === "idle") {
        keptId = id;
        setState("kept", "Already in your library. Click to add this page to where it was found.");
        place();
      }
    },
    keepCurrent() {
      if (!current) return false;
      void keep("keyboard");
      return true;
    },
  };
}
