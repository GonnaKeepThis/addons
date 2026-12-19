import TOKENS from "../ui/tokens.css?inline";
import logoUrl from "../ui/logo.svg?inline";
import type { KeepToast } from "./keep";
import { pageHost } from "./page-host";
import { moment } from "../ui/copy";
import { watchLeave } from "../ui/hover";
import { asSentence } from "./sentence";
import { PAGE_ROOT } from "./page-root";

/**
 * The in-page answer to "Keep this": one toast in the corner, in a shadow
 * root so the page's styles cannot reach it. The look's typefaces fall back
 * to the system's: no font is loaded into other people's pages.
 */

const STYLE = `
${TOKENS}
:host { all: initial; }
.toast {
  position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;
  display: flex; align-items: center; gap: 12px; max-width: min(380px, calc(100vw - 36px));
  padding: 10px 12px; font: 400 14px/1.35 var(--gk-font-prose); color: var(--gk-ink);
  background: var(--gk-panel); border: var(--gk-rule) solid var(--gk-edge); border-radius: var(--gk-r);
  box-shadow: var(--gk-soft);
  transform: translateY(0); opacity: 1;
  transition: transform var(--gk-fast) var(--gk-out), opacity var(--gk-fast) var(--gk-out);
  cursor: default;
}
.toast.enter { transform: translateY(10px); opacity: 0; }
.toast img { width: 26px; height: 26px; flex: none; }
.toast .title { display: block; font: 700 13px/1.3 var(--gk-font-facts); letter-spacing: 0.02em; }
/* Kept: the title is the stamp. */
.toast:is(.saved, .duplicate) .title {
  display: inline-block; margin-bottom: 4px; padding: 3px 7px;
  color: var(--gk-on-mark); background: var(--gk-mark); transform: rotate(var(--gk-stamp-tilt));
}
:host([data-theme="day"]) .toast:is(.saved, .duplicate) .title {
  color: var(--gk-mark); background: transparent; border: 3px double var(--gk-mark); letter-spacing: 0.14em; text-transform: uppercase;
}
.toast.error { border-color: var(--gk-warn); }
.toast.error .title { color: var(--gk-warn); }
.toast .sub { display: block; font-size: 13px; color: var(--gk-ink-2); }
.toast .act {
  flex: none; margin-left: 4px; padding: 4px 10px; cursor: pointer;
  font: 700 12px/1.2 var(--gk-font-facts); color: var(--gk-ink); background: transparent;
  border: var(--gk-bw) solid var(--gk-control-edge); border-radius: var(--gk-r-pill); box-shadow: none;
}
.toast .act:hover { background: var(--gk-paper-2); }
.toast .act:focus-visible { outline: 2px solid var(--gk-act); outline-offset: 2px; }
.toast .act[hidden] { display: none; }
@media (prefers-reduced-motion: reduce) { .toast, .toast .act { transition: none; } }
`;

const HIDE_AFTER_MS = { busy: 20_000, saved: 2600, duplicate: 3000, error: 7000 } as const;
/** A first-time hint is read, not glanced at. */
const HINT_MS = 9000;
/** Long enough to reach for Show. */
const SHOW_MS = 4500;

/** Reddit streams a video's picture and sound apart; when only the picture comes, the keep says so. */
export const SILENT_TITLE = "Kept, without sound";
export const SILENT = "Reddit gave only the picture of this video, so it is kept with no sound.";

/** Kept with the mark set: the stamp says so, on the button and on the sticker. */
export const NOT_FOR_AI_TITLE = "Kept · not for AI";
const NOT_FOR_AI_SUB = "It's in your library, marked not for AI.";

export function toastText(toast: KeepToast): { title: string; sub?: string } {
  switch (toast.kind) {
    case "busy":
      return { title: "Keeping…" };
    case "saved":
      if (toast.silent) return { title: SILENT_TITLE, sub: [SILENT, toast.notForAi ? NOT_FOR_AI_SUB : "", toast.hint].filter(Boolean).join(" ") };
      if (toast.notForAi) return { title: NOT_FOR_AI_TITLE, sub: toast.hint ?? NOT_FOR_AI_SUB };
      return { title: moment("kept"), sub: toast.hint ?? toast.places ?? "It's in your library." };
    case "duplicate":
      if (toast.notForAi) return { title: "Already in your library", sub: "Now marked not for AI." };
      return { title: "Already in your library", ...(toast.newContext ? { sub: "Added this page to where you found it." } : {}) };
    case "error":
      return { title: "Could not keep it", sub: asSentence(toast.message) };
  }
}

let host: HTMLElement | undefined;
/** The toast's root, kept here: closed in store builds, the host does not hand it out (lib/page-root.ts). */
let root: ShadowRoot | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The sticker on its way out; a new notice in that moment keeps it instead. */
let leaving: ReturnType<typeof setTimeout> | undefined;

export interface Notice {
  /** Sets the toast's tone: the KEPT stamp for a save, the needs-you rule for a failure, plain otherwise. */
  kind: KeepToast["kind"] | "info";
  title: string;
  sub?: string;
  /** One button on the sticker, e.g. Undo. */
  action?: { label: string; run: () => void };
  ms: number;
}

/** `open`: takes the user to the item just kept (its page in the library); the sticker then offers Show. */
export function showKeepToast(toast: KeepToast, doc: Document = document, open?: (id: string) => void): void {
  const id = toast.kind === "saved" || toast.kind === "duplicate" ? toast.id : undefined;
  const show = id && open ? { label: "Show", run: () => open(id) } : undefined;
  const ms = toast.kind === "saved" && (toast.hint || toast.silent) ? HINT_MS : show ? Math.max(SHOW_MS, HIDE_AFTER_MS[toast.kind]) : HIDE_AFTER_MS[toast.kind];
  showNotice({ kind: toast.kind, ...toastText(toast), ms, ...(show ? { action: show } : {}) }, doc);
}

/** One sticker in the corner of the page; a new one replaces the last. */
export function showNotice(notice: Notice, doc: Document = document): void {
  if (!host?.isConnected) {
    host = pageHost(doc, "gonnakeepthis-toast");
    root = host.attachShadow(PAGE_ROOT);
    // Built node by node: no markup strings in a page (AMO's linter flags innerHTML).
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: Node[]) => {
      const node = Object.assign(doc.createElement(tag), props);
      node.append(...kids);
      return node;
    };
    const created = el(
      "div",
      { className: "toast enter" },
      el("img", { alt: "", src: logoUrl }),
      el("span", {}, el("b", { className: "title" }), el("span", { className: "sub" })),
      el("button", { type: "button", className: "act" }),
    );
    created.setAttribute("role", "status");
    created.setAttribute("aria-live", "polite");
    root.append(el("style", { textContent: STYLE }), created);
    // Pointing at the sticker holds it; a click on it puts it away.
    created.title = "Click to dismiss";
    let stopWatch: (() => void) | undefined;
    const letGo = () => {
      stopWatch?.();
      stopWatch = undefined;
      clearTimeout(timer);
      timer = setTimeout(dismiss, 1500);
    };
    created.addEventListener("pointerenter", () => {
      clearTimeout(timer);
      // The page may re-render or scroll under the sticker with no pointerleave: it still lets go.
      stopWatch?.();
      if (host) stopWatch = watchLeave(host, letGo);
    });
    created.addEventListener("pointerleave", letGo);
    created.addEventListener("click", (e) => {
      if (!(e.target as Element).closest("button")) dismiss();
    });
    doc.documentElement.append(host);
  }
  clearTimeout(leaving);
  const box = root!.querySelector<HTMLElement>(".toast")!;
  box.className = `toast ${notice.kind}${box.classList.contains("enter") ? " enter" : ""}`;
  box.querySelector(".title")!.textContent = notice.title;
  const subEl = box.querySelector<HTMLElement>(".sub")!;
  subEl.textContent = notice.sub ?? "";
  subEl.hidden = !notice.sub;
  const act = box.querySelector<HTMLButtonElement>(".act")!;
  act.hidden = !notice.action;
  act.textContent = notice.action?.label ?? "";
  act.onclick = notice.action
    ? () => {
        notice.action!.run();
        dismiss();
      }
    : null;
  requestAnimationFrame(() => box.classList.remove("enter"));
  clearTimeout(timer);
  timer = setTimeout(dismiss, notice.ms);
}

function dismiss() {
  clearTimeout(timer);
  const box = root?.querySelector<HTMLElement>(".toast");
  if (!box) return;
  box.classList.add("enter");
  const gone = host;
  clearTimeout(leaving);
  leaving = setTimeout(() => {
    if (host === gone) gone?.remove();
  }, 250);
}
