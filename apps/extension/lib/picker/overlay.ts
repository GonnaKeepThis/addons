import { type Composer, type ComposerSite, deepActiveElement, genericComposer } from "@gonnakeepthis/core";
import { conversationKey } from "./sent-here";
import { timeAgo } from "../../ui/time";
import { addedByTail } from "../../ui/added-words";
import type {
  FinderSection,
  PickerAroundResponse,
  PickerDoor,
  PickerDoorId,
  PickerFileResponse,
  PickerItem,
  PickerRequest,
  PickerScope,
  PickerSearchResponse,
  PickerUsedResponse,
} from "./messages";
import TOKENS from "../../ui/tokens.css?inline";
import HOVERCARD from "../../ui/hovercard.css?inline";
import { hoverCards, placeCard } from "../../ui/hovercard";
import { pickerItemCard, pictureCard } from "../../ui/picture-card";
import logoUrl from "../../ui/logo.svg?inline";
import { LiveCache, prefersReducedMotion } from "../live-media";
import type { DiaryEntry } from "@gonnakeepthis/library";
import { pageHost } from "../page-host";
import { moment } from "../../ui/copy";
import { type ItemAction, HINT_WORDS, keyFor } from "../../ui/keymap";
import { moveSelection } from "./grid";
import { type PickerClipboard, base64ToBlob, browserClipboard, browserDownload, fillDrag, type Preview, previewOf } from "./transfer";
import {
  type FooterKey,
  type Held,
  type Order,
  type PickerPlace,
  NO_LINK,
  NOTHING_HELD,
  ORDER_WORDS,
  clickAction,
  copyPlan,
  doneText,
  emptyText,
  SEARCH_TIP_PLACEHOLDER,
  factsOf,
  fitsSeveral,
  footerKeys,
  heldOf,
  moreKeys,
  sectionHelp,
  sectionStarts as startsOf,
  sectionTitle,
  sendNote,
  sendPlan,
  severalHere,
  tileBadge,
  flipVersion,
  versionMark,
  withVersions,
} from "./tile";
import { pickerKey } from "./keys";

export type { PickerClipboard };

export interface PickerDeps {
  send: (request: PickerRequest) => Promise<unknown>;
  /** The site's reply boxes: finding one, what it answers, and putting a picture into it. */
  adapter?: ComposerSite;
  /** Any other text box (packages/adapter-chat web): tried when the site's own finds none. */
  fallback?: ComposerSite;
  clipboard?: PickerClipboard;
  download?: (blob: Blob, name: string) => void;
  doc?: Document;
  /** Opens the library on an item in a new tab, next to this one (⌘/Ctrl+Enter). */
  openItem?: (id: string) => void;
  /** The usage diary (lib/diary.ts): one entry per session, written by the worker if the diary is on. */
  diary?: (entry: DiaryEntry) => void;
  /** Where an empty picker's buttons lead: somewhere to keep from, or the library's import. */
  goTo?: (where: "keep" | "import") => void;
}

/** "GIF", "WEBP", "VIDEO": a file kind as a short word. */
const kindWord = (mimeType: string) => (mimeType.startsWith("video/") ? "videos" : `${mimeType.replace("image/", "").toUpperCase()}s`);

/** How a picker session ended, for the diary. */
type Outcome = "inserted" | "copied" | "downloaded" | "link" | "dragged" | "escaped" | "clicked-away" | "toggled" | "error";

/** One line for this page, said once while the picker is open (Firefox on a Mac: why the shortcut needed a right-click). */
export interface PageNote {
  text: string;
  action?: { label: string; run: () => void };
}

export interface Picker {
  /** Shows a note for this page now, or at the next open; it goes when the picker closes. */
  say(note: PageNote): void;
  readonly isOpen: boolean;
  open(): void;
  close(): void;
  toggle(): void;
  destroy(): void;
}

/** "send": into the reply box where it takes it, else onto the clipboard. "copy" skips the box. */
type Action = "send" | "copy" | "download" | "link";
type UsedAction = "inserted" | "copied" | "downloaded" | "link" | "dragged";

const COLUMNS = 4;
const LIMIT = 40;
/** How long a tile must stay hovered or selected before its original is asked for. */
const PLAY_DELAY_MS = 180;
/** Originals held while the picker is open, newest first; dropped when it closes. */
const PREVIEWS = 6;
const WIDTH = 440;
const GAP = 6;
/** One row of tiles: the grid never shrinks below this to fit beside a reply box. */
const MIN_GRID_HEIGHT = 96;

const STYLE = `
${TOKENS}
${HOVERCARD}
:host { all: initial; }
* { box-sizing: border-box; }
/*
 * Day or Night as the Look setting says (tokens on the host). Other people's
 * sites can't be relied on to give us our typefaces, so no font is loaded
 * here: the token stacks fall back to the system's serif and monospace by
 * day and its heaviest sans by night. Tiles never rotate here; the selected
 * one carries an offset shadow. Pictures keep their real colours.
 */
.panel {
  position: fixed; z-index: 2147483647; width: ${WIDTH}px; max-width: calc(100vw - 16px);
  display: flex; flex-direction: column; gap: 10px; padding: 12px;
  font: 15px/1.35 var(--gk-font-prose); color: var(--gk-ink);
  background: var(--gk-paper); border: var(--gk-rule) solid var(--gk-edge);
  border-radius: var(--gk-r-lg); box-shadow: var(--gk-soft);
  animation: gk-open var(--gk-fast) var(--gk-out) both;
}
.panel[hidden] { display: none; }
/* The Peek (⌘I): the picture card, as a panel beside the picker. */
.gk-hc.peek { pointer-events: auto; width: 280px; max-height: calc(100vh - 16px); overflow-y: auto; scrollbar-width: thin; }
.peek .doors h4 { margin: 4px 0 6px; font: 12px/1.4 var(--gk-font-facts); color: var(--gk-ink-3); font-weight: 400; }
.peek .doors ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.peek .door {
  display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; min-height: 30px; padding: 4px 8px;
  font: 14px/1.2 var(--gk-font-prose); color: var(--gk-ink); text-align: left; cursor: pointer;
  background: transparent; border: 1px solid var(--gk-line); border-radius: var(--gk-r);
}
.peek .door:hover { border-color: var(--gk-control-edge); }
.peek .door:focus-visible { outline: 2px solid var(--gk-focus); outline-offset: 1px; }
.peek .door .n { font: 12px var(--gk-font-facts); color: var(--gk-ink-3); }
.peek .door.all { border-style: dashed; }
.peek .quiet { font-size: 13px; }
.around-chip {
  padding: 2px 8px; font: 13px/1.3 var(--gk-font-prose); color: var(--gk-paper); cursor: pointer; white-space: nowrap;
  max-width: 220px; overflow: hidden; text-overflow: ellipsis;
  background: var(--gk-ink); border: 1px solid var(--gk-ink); border-radius: var(--gk-r);
}
.around-chip[hidden] { display: none; }
@keyframes gk-open { from { opacity: 0; transform: translateY(-4px); } }
.head { display: flex; align-items: center; gap: 8px; }
.head img { width: 20px; height: 20px; flex: none; }
.head .title {
  font: var(--gk-title-weight) 15px/1.1 var(--gk-font-title); text-transform: var(--gk-title-case);
  letter-spacing: var(--gk-title-spacing);
}
.head .count { margin-left: auto; color: var(--gk-ink-3); font: 12px/1.2 var(--gk-font-facts); font-variant-numeric: tabular-nums; white-space: nowrap; }
.head .count:empty { display: none; }
.order {
  padding: 2px 8px; font: 14px/1.3 var(--gk-font-prose); color: var(--gk-ink); cursor: pointer; white-space: nowrap;
  background: transparent; border: 1px solid var(--gk-line); border-radius: var(--gk-r);
}
.head .count:empty + .order { margin-left: auto; }
.order::after { content: " ▾"; font-size: 11px; }
.order[aria-expanded="true"], .order:hover { border-color: var(--gk-control-edge); }
.pop {
  position: absolute; z-index: 2; min-width: 190px; padding: 4px 0; font-size: 14px;
  background: var(--gk-panel); border: var(--gk-rule) solid var(--gk-edge); border-radius: var(--gk-r); box-shadow: var(--gk-soft);
}
.pop[hidden] { display: none; }
.pop button {
  display: flex; justify-content: space-between; gap: 16px; width: 100%; padding: 6px 12px; text-align: left; cursor: pointer;
  font: inherit; color: var(--gk-ink); background: transparent; border: 0;
}
.pop button:hover { background: var(--gk-paper-2); }
.pop button[aria-checked="true"] { background: var(--gk-ink); color: var(--gk-paper); }
.pop .k { font: 12px/1.6 var(--gk-font-facts); opacity: 0.85; }
.pop .note { padding: 6px 12px 2px; margin-top: 4px; border-top: 1px solid var(--gk-line); font-size: 13px; color: var(--gk-ink-3); }
input {
  width: 100%; padding: 8px 10px; font: 15px/1.2 var(--gk-font-prose); color: inherit;
  background: var(--gk-panel); border: var(--gk-rule) solid var(--gk-control-edge); border-radius: var(--gk-r); outline: none;
}
input::placeholder { color: var(--gk-ink-3); }
input:focus { box-shadow: var(--gk-focus-field); }
.grid {
  display: grid; grid-template-columns: repeat(${COLUMNS}, 1fr); gap: 8px; padding: 2px 6px 6px 2px;
  max-height: 324px; overflow-y: auto; scrollbar-width: thin;
}
/* Square by padding, not aspect-ratio: Firefox lets rows of aspect-ratio tiles with overflow hidden
   shrink to fit a height-limited scroller, so they overlapped like a fanned deck (as the sidebar once did). */
.tile {
  position: relative; height: 0; padding: 100% 0 0; overflow: hidden; cursor: pointer;
  background: var(--gk-paper-2); border: var(--gk-rule) solid var(--gk-line); border-radius: var(--gk-r-sm);
  color: var(--gk-ink-2); font: inherit;
  transition: transform var(--gk-fast) var(--gk-out), box-shadow var(--gk-fast) var(--gk-out);
}
.tile:hover { border-color: var(--gk-control-edge); }
/* The selection mark: an offset shadow, never a rotation. */
.tile[aria-selected="true"] {
  border-color: var(--gk-sel); outline: 2px solid var(--gk-sel); outline-offset: -1px;
  box-shadow: 3px 3px 0 var(--gk-sel); transform: translate(-1px, -1px); z-index: 1;
}
/* Picking several (where the box takes several): a tick on hover, numbered once picked. */
.tick {
  position: absolute; top: 5px; right: 5px; width: 20px; height: 20px; display: none; z-index: 1; cursor: pointer;
  font: 700 12px/16px var(--gk-font-facts); text-align: center; color: var(--gk-over);
  background: var(--gk-scrim); border: 2px solid var(--gk-over); box-shadow: 0 0 0 1px var(--gk-over-edge);
}
.panel[data-several] .tile:hover .tick, .tile[data-picked] .tick { display: block; }
.tile[data-picked] .tick { color: var(--gk-on-act); background: var(--gk-act); border-color: var(--gk-act); }
.tile[data-picked] { outline: 2px solid var(--gk-act); outline-offset: -1px; }
.tile[data-picked] .corner { top: 28px; }
.tile[data-picked] .sent { opacity: 0; }
.tile img, .tile video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.tile video + img { display: none; }
/* Whole lines only: a long name ends with an ellipsis, never cut through a line. */
.tile .label {
  position: absolute; inset: 22px 8px auto; overflow: hidden; font-size: 12px; line-height: 1.2; font-weight: 700; word-break: break-word;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; line-clamp: 4;
}
/* Labels over a picture: an opaque ground, legible on any colour. Flush in a top corner,
   never at the bottom, where reaction GIFs carry their subtitles; and they give way on the
   tile being looked at, which moves (so it says GIF by itself) and shows its own caption whole. */
.corner, .sent {
  position: absolute; top: 0; padding: 1px 4px; font: 600 12px/1.15 var(--gk-font-facts); letter-spacing: 0.04em;
  color: var(--gk-ink); background: var(--gk-panel); border: 0 solid var(--gk-edge);
  transition: opacity var(--gk-fast) var(--gk-out);
}
.corner { right: 0; display: flex; align-items: center; gap: 4px; border-width: 0 0 1px 1px; }
.sent { left: 0; border-width: 0 1px 1px 0; }
@media (prefers-reduced-motion: no-preference) {
  .tile:hover .corner, .tile[aria-selected="true"] .corner, .tile:hover .sent, .tile[aria-selected="true"] .sent { opacity: 0; }
  /* A pile's place among its versions stays: it changes while the tile is looked at. */
  .tile:hover .corner.stay, .tile[aria-selected="true"] .corner.stay { opacity: 1; }
}
.panel[data-several] .tile:hover .corner.stay { top: 28px; }
.scopes { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: -2px 0; }
.scopes[hidden] { display: none; }
.scopes button {
  flex: none; padding: 3px 9px; font: 500 12px/1.3 var(--gk-font-facts); color: var(--gk-ink-2); cursor: pointer;
  background: transparent; border: 1px solid var(--gk-line); border-radius: var(--gk-r-pill); max-width: 160px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.scopes button[aria-pressed="true"] { color: var(--gk-paper); background: var(--gk-ink); border-color: var(--gk-ink); }
.tile .shelf { display: block; width: 8px; height: 8px; border-radius: var(--gk-r-dot); background: var(--gk-ink); }
.foot { display: flex; align-items: center; gap: 10px; min-height: 34px; padding-top: 8px; border-top: 1px solid var(--gk-line); position: relative; }
.info { flex: 1; min-width: 0; font-size: 14px; color: var(--gk-ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.info b { color: var(--gk-ink); font-weight: 600; }
.info .facts { font: 12px var(--gk-font-facts); color: var(--gk-ink-3); }
.info .why { display: block; overflow: hidden; text-overflow: ellipsis; color: var(--gk-ai); font: 14px/1.35 var(--gk-font-prose); }
.info .why::before { content: var(--gk-ai-mark); }
:host([data-theme="day"]) .info .why { font-style: italic; }
/* A line of its own height, whatever the grid does: Firefox squeezes a row whose only item hides its
   overflow down to nothing in a height-limited scroller, and the title was gone (as the popup's once was). */
.sep {
  min-height: 21px;
  grid-column: 1 / -1; display: flex; align-items: baseline; gap: 8px; margin: 8px 2px 0; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis;
  /* Room for the heavier night face and for the dotted line under a title with help: neither is cut. */
  font: var(--gk-title-weight) 14px/21px var(--gk-font-title); text-transform: var(--gk-title-case);
  letter-spacing: var(--gk-title-spacing); color: var(--gk-ink);
}
.sep:first-child { margin-top: 0; }
/* Already sent in this conversation: says so, and keeps its colours. */
.tile[data-sent="true"] { border-style: dashed; }
.info .sent-line { display: block; color: var(--gk-ink-2); }
.empty { grid-column: 1 / -1; padding: 26px 8px; color: var(--gk-ink-2); text-align: center; font: 15px/1.4 var(--gk-font-prose); }
.page-note { display: flex; align-items: center; gap: 10px; padding: 8px 2px 2px; border-top: 1px solid var(--gk-line); font: 15px/1.4 var(--gk-font-prose); color: var(--gk-ink-2); }
.page-note[hidden] { display: none; }
.page-note button {
  flex: none; padding: 5px 10px; font: 600 12px/1.2 var(--gk-font-facts); color: var(--gk-ink); background: var(--gk-panel); cursor: pointer;
  border: var(--gk-rule) solid var(--gk-control-edge); border-radius: var(--gk-r);
}
.empty .start { display: flex; justify-content: center; gap: 8px; margin-top: 14px; }
.empty .start button {
  padding: 7px 12px; font: 600 13px/1.2 var(--gk-font-facts); color: var(--gk-ink); background: var(--gk-panel); cursor: pointer;
  border: var(--gk-rule) solid var(--gk-control-edge); border-radius: var(--gk-r);
}
.empty .start button:first-child { background: var(--gk-act); color: var(--gk-on-act); border-color: var(--gk-act); }
.actions { display: flex; gap: 6px; }
.actions[hidden] { display: none; }
.actions button {
  flex: 1; padding: 7px; font: 600 13px/1.2 var(--gk-font-facts); color: var(--gk-ink); background: var(--gk-panel); cursor: pointer;
  border: var(--gk-rule) solid var(--gk-control-edge); border-radius: var(--gk-r);
}
.actions button:focus, .actions button[data-active="true"] {
  outline: none; background: var(--gk-act); color: var(--gk-on-act); border-color: var(--gk-act);
}
.status { color: var(--gk-warn); font-weight: 600; }
.status:empty { display: none; }
.hint { display: flex; align-items: center; gap: 10px; flex: 1 1 auto; min-width: 0; font-size: 14px; color: var(--gk-ink); white-space: nowrap; }
.hint .go { font-weight: 600; }
.hint .held .go, .hint .many .go { padding: 2px 8px; color: var(--gk-on-act); background: var(--gk-act); }
.hint .held kbd, .hint .many kbd { color: inherit; border-color: currentColor; }
.hint .facts { font: 12px var(--gk-font-facts); color: var(--gk-ink-3); }
.hint .say { flex: 1 1 0; min-width: 0; font-size: 13px; line-height: 1.3; color: var(--gk-ink-2); white-space: normal; }
.more {
  flex: none; padding: 0 7px; font: 15px/22px var(--gk-font-prose); color: var(--gk-ink-2); cursor: pointer;
  background: transparent; border: 1px solid var(--gk-line); border-radius: var(--gk-r);
}
.more[hidden] { display: none; }
.more:hover, .more[aria-expanded="true"] { border-color: var(--gk-control-edge); color: var(--gk-ink); }
.loading { grid-column: 1 / -1; min-height: 26px; padding: 6px; text-align: center; font: 12px var(--gk-font-facts); color: var(--gk-ink-3); }
.loading[hidden] { display: none; }
kbd {
  display: inline-block; min-width: 18px; margin-right: 4px; padding: 0 4px; text-align: center;
  font: 600 12px/16px var(--gk-font-facts); color: var(--gk-ink);
  background: transparent; border: 1px solid var(--gk-control-edge); border-radius: var(--gk-r-sm);
}
.toast {
  position: fixed; z-index: 2147483647; padding: 7px 12px 7px 10px; display: flex; align-items: center; gap: 7px;
  font: 700 13px/1.2 var(--gk-font-facts); color: var(--gk-paper); background: var(--gk-ink);
  border: var(--gk-rule) solid var(--gk-ink); border-radius: var(--gk-r); pointer-events: none;
  animation: gk-toast var(--gk-fast) var(--gk-out) both;
}
.toast::before { content: "✓"; font-size: 14px; }
@keyframes gk-toast { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .panel, .toast, .tile { animation: none !important; transition: none !important; } }
`;

/**
 * The quick picker: a search box and a grid of the library, opened by the
 * keyboard shortcut next to the reply box the user is typing in.
 *
 * It lives in a closed shadow root, so the page can neither style it nor
 * read the user's library out of it. Picking copies the picture to the
 * clipboard and puts focus back in the reply box, ready to paste. Animations
 * cannot go through the clipboard (it only holds a still PNG), so for those
 * the picker offers a download or the link, or the tile can be dragged out.
 */
export function createPicker(deps: PickerDeps): Picker {
  const doc = deps.doc ?? document;
  const win = doc.defaultView ?? window;
  const clipboard = deps.clipboard ?? browserClipboard;
  const download = deps.download ?? ((blob: Blob, name: string) => browserDownload(blob, name, doc));

  const host = pageHost(doc, "gonnakeepthis-picker");
  const shadow = host.attachShadow({ mode: "closed" });
  // Built node by node: no markup strings, nothing for a store linter to flag.
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text = "") => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text) node.textContent = text;
    return node;
  };
  const style = el("style", {}, STYLE);
  const panel = el("div", { class: "panel", role: "dialog", "aria-label": "Pick a reaction" });
  const input = el("input", {
    type: "search",
    placeholder: SEARCH_TIP_PLACEHOLDER,
    "aria-label": "Search your reactions",
    autocomplete: "off",
    spellcheck: "false",
    role: "combobox",
    "aria-expanded": "true",
    "aria-controls": "grid",
  });
  const head = el("div", { class: "head" });
  const count = el("span", { class: "count" });
  // The order, where "52 kept" used to stand: one choice for every picker.
  const orderButton = el("button", { type: "button", class: "order", "aria-haspopup": "menu", "aria-expanded": "false", title: "Order" }, ORDER_WORDS.top);
  // Around one picture (a door in the Peek): says so, and × goes back to everything.
  const aroundChip = el("button", { type: "button", class: "around-chip", title: "Back to everything (esc)" });
  aroundChip.hidden = true;
  head.append(el("img", { src: logoUrl, alt: "" }), el("span", { class: "title" }, "Pick a reaction"), aroundChip, count, orderButton);
  const orderMenu = el("div", { class: "pop", role: "menu", "aria-label": "Order" });
  orderMenu.hidden = true;
  const grid = el("div", { class: "grid", id: "grid", role: "listbox", "aria-label": "Reactions" });
  // With shelves (lib/picker/scopes.ts): All, Mine and one chip per shelf. Tab cycles through them.
  const scopeBar = el("div", { class: "scopes", role: "toolbar", "aria-label": "Search in" });
  scopeBar.hidden = true;
  const info = el("div", { class: "info", "aria-live": "polite" });
  const actions = el("div", { class: "actions" });
  const actionButtons = (["Download", "Copy link"] as const).map((label) => el("button", { type: "button" }, label));
  actions.append(...actionButtons);
  actions.hidden = true;
  const status = el("div", { class: "status", role: "alert" });
  const hint = el("div", { class: "hint" });
  // Everything this picture can do here, with its key: what the footer leaves out.
  const moreButton = el("button", { type: "button", class: "more", "aria-haspopup": "menu", "aria-expanded": "false", title: "Everything you can do with it" }, "⋯");
  const moreMenu = el("div", { class: "pop", role: "menu", "aria-label": "Actions" });
  moreMenu.hidden = true;
  const foot = el("div", { class: "foot" });
  foot.append(info, hint, moreButton, moreMenu);
  // A word for this page, once (Picker.say): above the footer, quiet, with its one button. Goes when the picker closes.
  const note = el("div", { class: "page-note", role: "note" });
  note.hidden = true;
  const say = ({ text, action }: PageNote) => {
    note.textContent = "";
    note.append(el("span", {}, text));
    if (action) {
      const button = el("button", { type: "button" }, action.label);
      button.addEventListener("click", () => {
        outcome = "clicked-away";
        picker.close();
        action.run();
      });
      note.append(button);
    }
    note.hidden = !open;
    noteWaiting = !open;
  };
  let noteWaiting = false;
  panel.append(head, orderMenu, input, scopeBar, grid, actions, status, note, foot);
  // The Peek (⌘I): the selected picture bigger, its facts, the doors around it.
  // Beside the panel, following the arrows; never over the tiles.
  // Drawn as a picture card (ui/hovercard.css), but a real panel: it takes the pointer, its doors are buttons.
  const peek = el("aside", { class: "gk-hc peek", "data-kind": "card", "aria-label": "The selected picture" });
  peek.hidden = true;
  shadow.append(style, panel, peek);
  panel.hidden = true;

  const thumbs = new Map<string, string | undefined>();
  let items: PickerItem[] = [];
  /** Nothing typed: the index where each section starts, and its heading. */
  let sectionStarts = new Map<number, FinderSection["id"]>();
  /** The Peek is on: it stays on, following the selection, until ⌘I or Esc. */
  let peeking = false;
  /** Around one picture: everything closest first, or one door of it. */
  let around: { id: string; title: string; door?: { id: PickerDoorId; title: string } } | undefined;
  /** The doors of each picture asked about this session. */
  const doors = new Map<string, PickerDoor[] | "asking">();
  let selected = -1;
  let menuIndex = -1;
  let open = false;
  let busy = false;
  let seq = 0;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let session = "";
  let composer: Composer | undefined;
  /** Whoever found the composer, and so can fill it. */
  let composerSite: ComposerSite | undefined;
  let restoreFocus: Element | null = null;
  let lastText = "";
  /** Undefined until the worker says which scope this site opens on. */
  let scope: string | undefined;
  let scopeChips: PickerScope[] = [];
  let hovered = -1;
  let liveTile: HTMLElement | undefined;
  let playTimer: ReturnType<typeof setTimeout> | undefined;
  // For the diary: what this session did, reported once when it closes.
  let openedAt = 0;
  let searches = 0;
  let lastQuery = "";
  let suggestedFirst = false;
  let libraryTotal = 0;
  let outcome: Outcome | undefined;
  let pickedRank: number | undefined;
  let insertFailed = false;
  let insertProblem: string | undefined;
  let composerKind: "site" | "generic" | "none" = "none";
  /** How many the list holds in all; the grid loads the rest as it scrolls. */
  let total = 0;
  let loadingMore = false;
  /** The order shown (the worker remembers it for every picker), and one just chosen here. */
  let order: Order = "top";
  let orderAsked: Order | undefined;
  /** Modifier keys held now: the footer shows what they do. */
  let held: Held = NOTHING_HELD;
  /** Pictures picked to go together, in order, where the box takes several. */
  let picked: string[] = [];

  // The original of the hovered (else the selected) animated tile, played in
  // place of its still. Data URLs, like the thumbnails: they load under the
  // site's content security policy where blob: URLs may not.
  const previews = new LiveCache<Preview>(async (id) => {
    return previewOf((await deps.send({ type: "gonnakeepthis/picker-file", id, as: "preview" })) as PickerFileResponse | undefined);
  }, undefined, PREVIEWS);

  const still = (tile: HTMLElement) => {
    delete tile.dataset.playing;
    tile.querySelector("video")?.remove();
    const img = tile.querySelector("img");
    if (img?.dataset.still) img.src = img.dataset.still;
    else if (img?.dataset.added) img.remove();
    tile.querySelector<HTMLElement>(".label")?.removeAttribute("hidden");
  };

  const play = (tile: HTMLElement, item: PickerItem, url: string) => {
    if (item.mimeType.startsWith("video/")) {
      const video = doc.createElement("video");
      video.muted = true;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      video.setAttribute("aria-hidden", "true");
      video.addEventListener("error", () => still(tile), { once: true });
      video.src = url;
      tile.prepend(video);
      void video.play?.()?.catch(() => undefined);
    } else {
      let img = tile.querySelector("img");
      if (!img) {
        img = doc.createElement("img");
        img.alt = item.title ?? "reaction";
        img.draggable = false;
        img.dataset.added = "true";
        tile.prepend(img);
      }
      // Decoded first, then swapped: setting src straight away left a moment
      // with no picture, where Firefox paints the alt text.
      const target = img;
      tile.dataset.playing = url;
      const swap = () => {
        if (!target.isConnected || tile.dataset.playing !== url) return;
        target.addEventListener("error", () => still(tile), { once: true });
        target.src = url;
      };
      const next = new Image();
      if (typeof next.decode !== "function") swap();
      else {
        next.src = url;
        // A picture that will not decode still gets its chance; its error puts the still back.
        void next.decode().then(swap, swap);
      }
    }
    tile.querySelector<HTMLElement>(".label")?.setAttribute("hidden", "");
  };

  /** Moves the playing animation to the tile under the pointer, else the selected one. */
  const updateLive = () => {
    clearTimeout(playTimer);
    const index = hovered >= 0 ? hovered : selected;
    const tile = index >= 0 ? grid.querySelector<HTMLElement>(`#tile-${index}`) ?? undefined : undefined;
    if (tile === liveTile) return;
    if (liveTile) still(liveTile);
    liveTile = undefined;
    const item = items[index];
    if (!tile || !item?.animated || prefersReducedMotion(win)) return;
    liveTile = tile;
    const start = () => {
      const ready = previews.peek(item.id);
      if (ready) return play(tile, item, ready.url);
      void previews.get(item.id).then((got) => {
        if (got && open && liveTile === tile && tile.isConnected) play(tile, item, got.url);
      });
    };
    if (previews.peek(item.id)) start();
    else playTimer = setTimeout(start, PLAY_DELAY_MS);
  };

  /** Whether this reply box takes this file; a subreddit may take pictures but not GIFs. */
  const insertsHere = (item: PickerItem | undefined) =>
    !!(composer?.insertable && composerSite && (!item || !composer.accepts?.length || composer.accepts.includes(item.mimeType)));
  /** Why the box will not take it, said before the pick rather than after. */
  const refusedHere = (item: PickerItem | undefined) =>
    item && composer?.insertable && composerSite && composer.accepts?.length && !composer.accepts.includes(item.mimeType)
      ? `no ${kindWord(item.mimeType)} here`
      : "";
  /** What this picker can do with this picture, beside this reply box, and what the site does with what it takes. */
  const placeFor = (item: PickerItem | undefined): PickerPlace => {
    const refuses = refusedHere(item);
    const sends = composer?.insertable ? composerSite?.sends : undefined;
    return { inserts: insertsHere(item), menu: true, opens: !!deps.openItem, file: false, ...(sends ? { sends } : {}), ...(refuses ? { refuses } : {}) };
  };

  // Tips and help only: a picture's own card is the Peek, on ⌘I (no picture cards on hover).
  const cards = hoverCards({ root: shadow, layer: shadow, doc });

  /** Draws the Peek for the selected picture: bigger (moving if its tile is), facts, tags, keys, doors. */
  const drawPeek = () => {
    const item = items[selected];
    if (!peeking || !open || !item || menuIndex >= 0) {
      peek.hidden = true;
      return;
    }
    const tile = grid.querySelector(`#tile-${selected}`);
    const media = tile?.querySelector<HTMLImageElement | HTMLVideoElement>("video, img");
    const src = media?.getAttribute("src") || thumbs.get(item.contentHash);
    // The Peek is opened on purpose: a video plays with its sound and controls (ui/video-sound.ts).
    const view = src ? { src, video: media?.tagName === "VIDEO", alt: item.title ?? "", open: true } : undefined;
    const keys = moreKeys(item, placeFor(item))
      .filter((k) => k.action !== "peek")
      .map(({ word, key }) => ({ word, key }));
    peek.textContent = "";
    peek.dataset.id = item.id;
    peek.append(pictureCard(doc, pickerItemCard(item, view, keys)));
    const box = el("section", { class: "doors", "aria-label": "Around it" });
    box.append(el("h4", {}, "Around it"));
    peek.append(box);
    fillDoors(item, box);
    peek.hidden = false;
    placePeek();
  };
  const fillDoors = (item: PickerItem, box: HTMLElement) => {
    const known = doors.get(item.id);
    if (!known) {
      doors.set(item.id, "asking");
      void deps
        .send({ type: "gonnakeepthis/picker-around", id: item.id, session, ...(scope ? { scope } : {}) })
        .then((r) => {
          const res = r as PickerAroundResponse | undefined;
          if (res?.ok) doors.set(item.id, res.doors);
          else doors.delete(item.id);
          if (res?.ok && peeking && peek.dataset.id === item.id) drawPeek();
        })
        .catch(() => doors.delete(item.id));
    }
    if (!known || known === "asking") return void box.append(el("p", { class: "quiet" }, "Looking around…"));
    if (!known.length) return void box.append(el("p", { class: "quiet" }, "Nothing else from its post, its place or its tags yet."));
    const list = el("ul");
    const door = (label: string, n: string, run: () => void, cls = "door") => {
      const b = el("button", { type: "button", class: cls });
      b.append(el("span", {}, label), el("span", { class: "n" }, n));
      b.addEventListener("mousedown", (e) => e.preventDefault()); // focus stays in the search box
      b.addEventListener("click", run);
      const li = el("li");
      li.append(b);
      list.append(li);
    };
    for (const d of known) door(d.title, String(d.count), () => goAround(item, d));
    door("Everything, closest first", "", () => goAround(item), "door all");
    box.append(list);
  };
  /** Shows the pictures around `item`: closest first, or only behind one door. */
  const goAround = (item: PickerItem, door?: PickerDoor) => {
    around = { id: item.id, title: item.title ?? "this one", ...(door ? { door: { id: door.id, title: door.title } } : {}) };
    input.value = "";
    showAround();
    clearTimeout(debounce);
    void search("");
  };
  const leaveAround = () => {
    around = undefined;
    showAround();
    clearTimeout(debounce);
    void search(input.value);
  };
  const showAround = () => {
    aroundChip.hidden = !around;
    aroundChip.textContent = around ? `${around.door ? around.door.title : "Around"} · “${around.title}” ×` : "";
  };
  aroundChip.addEventListener("mousedown", (e) => e.preventDefault());
  aroundChip.addEventListener("click", () => leaveAround());
  const togglePeek = (on = !peeking) => {
    peeking = on;
    drawPeek();
  };
  /** Where the box takes several pictures in one message, and this picker may pick several. */
  const several = () => severalHere(composer, insertsHere(undefined));
  const holding = () => held.mod || held.shift || held.alt;
  const setHint = () => {
    const item = items[selected];
    hint.textContent = "";
    const pair = (key: string, word: string, cls = "") => {
      const span = el("span", cls ? { class: cls } : {});
      const go = el("span", { class: "go" });
      go.append(el("kbd", {}, key), word);
      span.append(go);
      hint.append(span);
    };
    if (menuIndex >= 0) {
      // The clipboard only takes a still PNG, so animations get no copy; dragging the tile carries the moving file.
      pair("←→", "Choose");
      pair("↵", "Do it");
      hint.append(el("span", { class: "say" }, "or drag the tile out"));
      moreButton.hidden = true;
      return;
    }
    if (picked.length) {
      pair("↵", `Send ${picked.length}`, "many");
      moreButton.hidden = true;
      return;
    }
    // Said before the pick: why ↵ won't put it in whole here, and what it does instead.
    const note = sendNote(item, placeFor(item));
    const keys: FooterKey[] = footerKeys(item, placeFor(item), held);
    for (const k of keys) pair(k.key, k.word, holding() ? "held" : "");
    // A pile says how to see its other versions: the tile shows one of them only.
    const versionKey = item?.versions && !holding() ? keyFor("picker", "version") : undefined;
    if (versionKey) pair(versionKey, HINT_WORDS.version);
    if (note && keys.length && !holding()) hint.append(el("span", { class: "say" }, note));
    moreButton.hidden = !item;
  };

  /** The ⋯ list: every action with its key, and Tab for the scopes when there are any. */
  const openMore = () => {
    const item = items[selected];
    if (!item) return;
    moreMenu.textContent = "";
    for (const k of moreKeys(item, placeFor(item))) {
      const b = el("button", { type: "button", role: "menuitem" });
      b.append(el("span", {}, k.word), el("span", { class: "k" }, k.key));
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        closePops();
        runAction(k.action);
      });
      moreMenu.append(b);
    }
    if (scopeChips.length) moreMenu.append(el("div", { class: "note" }, "Tab moves between your libraries"));
    moreMenu.hidden = false;
    moreButton.setAttribute("aria-expanded", "true");
    moreMenu.style.right = "0px";
    moreMenu.style.bottom = "40px";
  };
  const openOrder = () => {
    orderMenu.textContent = "";
    for (const k of Object.keys(ORDER_WORDS) as Order[]) {
      const b = el("button", { type: "button", role: "menuitemradio", "aria-checked": String(k === order) });
      b.append(el("span", {}, ORDER_WORDS[k]), el("span", { class: "k" }, k === order ? "✓" : ""));
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        closePops();
        if (k === order) return;
        orderAsked = k;
        clearTimeout(debounce);
        void search(input.value);
      });
      orderMenu.append(b);
    }
    orderMenu.append(el("div", { class: "note" }, "Remembered in every picker"));
    orderMenu.hidden = false;
    orderButton.setAttribute("aria-expanded", "true");
    orderMenu.style.right = "12px";
    orderMenu.style.top = `${head.offsetTop + head.offsetHeight + 4}px`;
  };
  const closePops = () => {
    const was = !moreMenu.hidden || !orderMenu.hidden;
    moreMenu.hidden = true;
    orderMenu.hidden = true;
    moreButton.setAttribute("aria-expanded", "false");
    orderButton.setAttribute("aria-expanded", "false");
    return was;
  };
  const showOrder = (next: Order) => {
    order = next;
    orderButton.textContent = ORDER_WORDS[next];
  };

  const anchorRect = (): DOMRect | undefined => {
    const anchor = composer?.anchor;
    if (!anchor?.isConnected) return undefined;
    const rect = anchor.getBoundingClientRect();
    return rect.width || rect.height ? rect : undefined;
  };

  const place = () => {
    if (!open) return;
    const vw = win.innerWidth;
    const vh = win.innerHeight;
    const w = Math.min(WIDTH, vw - 16);
    const rect = anchorRect();
    grid.style.maxHeight = "";
    let h = panel.offsetHeight || 420;
    let top: number;
    let left: number;
    if (rect) {
      const below = vh - 8 - (rect.bottom + GAP);
      const above = rect.top - GAP - 8;
      if (h > below && h > above && grid.offsetHeight > 0) {
        // Neither side holds the whole panel: shrink the grid to the roomier
        // side rather than cover the reply box the user is typing in.
        const room = Math.max(below, above);
        grid.style.maxHeight = `${Math.max(MIN_GRID_HEIGHT, grid.offsetHeight - (h - room))}px`;
        h = panel.offsetHeight || h;
      }
      // Below the reply box if it fits, else above, else on the roomier side.
      top = h <= below ? rect.bottom + GAP : h <= above ? rect.top - GAP - h : below >= above ? rect.bottom + GAP : rect.top - GAP - h;
      left = rect.left;
    } else {
      top = vh * 0.15;
      left = (vw - w) / 2;
    }
    panel.style.top = `${Math.max(8, Math.round(top))}px`;
    panel.style.left = `${Math.round(Math.min(Math.max(8, left), vw - w - 8))}px`;
    placePeek();
  };
  /** Beside the panel, right if it fits, else left, else below; level with its top. */
  const placePeek = () => {
    if (peek.hidden) return;
    const box = panel.getBoundingClientRect();
    const { left, top } = placeCard("card", box, box, { width: peek.offsetWidth, height: peek.offsetHeight }, { width: win.innerWidth, height: win.innerHeight });
    peek.style.left = `${left}px`;
    peek.style.top = `${top}px`;
  };

  const describe = (item: PickerItem | undefined) => {
    info.textContent = "";
    if (picked.length) {
      const many = doc.createElement("b");
      many.textContent = `${picked.length} picked`;
      const clear = el("span", { class: "facts" });
      clear.append(" ", el("kbd", {}, "esc"), "clears");
      info.append(many, clear);
      return;
    }
    if (!item) return;
    const title = doc.createElement("b");
    title.textContent = item.title ?? "Untitled";
    const facts = [factsOf(item), item.shelves?.length ? `in ${item.shelves.join(", ")}${addedByTail(item.addedBy)}` : "", item.sentHere ? `sent here ${timeAgo(item.sentHere)}` : ""].filter(Boolean).join(" · ");
    info.append(title);
    if (facts) info.append(" ", el("span", { class: "facts" }, facts));
    // On a line of its own: the first line is cut at the panel's edge.
    if (item.why) {
      const why = doc.createElement("span");
      why.className = "why";
      why.textContent = `Suggested: ${item.why}`;
      info.append(why);
    }
  };

  const select = (index: number) => {
    grid.querySelector(`#tile-${selected}`)?.setAttribute("aria-selected", "false");
    selected = index;
    const tile = grid.querySelector<HTMLElement>(`#tile-${index}`);
    tile?.setAttribute("aria-selected", "true");
    // Always in view: the footer never names a picture you can't see.
    tile?.scrollIntoView?.({ block: "nearest" });
    input.setAttribute("aria-activedescendant", index >= 0 ? `tile-${index}` : "");
    describe(items[index]);
    updateLive();
    if (menuIndex < 0) setHint();
    if (peeking) drawPeek();
  };

  /** An empty library's two ways in are showing: Enter takes the first. */
  let startShown = false;
  /** Shown at the grid's end while more of the list is on its way. */
  const loading = el("div", { class: "loading" }, "loading more…");
  const render = (text: string, total: number) => {
    startShown = false;
    cards.hide();
    grid.textContent = "";
    grid.scrollTop = 0;
    hovered = -1;
    liveTile = undefined;
    if (!items.length) {
      const empty = doc.createElement("div");
      empty.className = "empty";
      const { title, hint, start } = emptyText(text, total, false, scope);
      empty.textContent = hint ? `${title} ${hint}` : title;
      // Nothing kept anywhere: the two ways in, as buttons rather than directions.
      startShown = !!(start && deps.goTo);
      if (start && deps.goTo) {
        const go = deps.goTo;
        const row = el("div", { class: "start" });
        const keep = el("button", { type: "button" }, "Go keep something");
        const pile = el("button", { type: "button" }, "Bring in a pile");
        keep.addEventListener("click", () => {
          outcome = "clicked-away";
          picker.close();
          go("keep");
        });
        pile.addEventListener("click", () => {
          outcome = "clicked-away";
          picker.close();
          go("import");
        });
        row.append(keep, pile);
        empty.append(row);
      }
      grid.append(empty);
    }
    grid.append(loading);
    appendTiles(0);
    selected = -1;
    select(items.length ? 0 : -1);
    place();
  };

  /** Draws the tiles from `from` on, before the loading line. */
  const appendTiles = (from: number) => {
    items.slice(from).forEach((item, k) => {
      const i = from + k;
      const heading = sectionStarts.get(i);
      if (heading) {
        const sep = doc.createElement("div");
        sep.className = "sep";
        sep.textContent = sectionTitle(heading);
        sep.dataset.help = sectionHelp(heading);
        grid.insertBefore(sep, loading);
      }
      grid.insertBefore(makeTile(item, i), loading);
    });
    markPicked();

    loading.hidden = items.length >= total;
  };

  /** Another version of the selected picture takes its tile: the pile flips in place. */
  const flip = (step: 1 | -1) => {
    const now = items[selected];
    const next = now && flipVersion(now, step);
    const old = grid.querySelector<HTMLElement>(`#tile-${selected}`);
    if (!now || !next || !old) return;
    if (liveTile === old) liveTile = undefined;
    picked = picked.filter((id) => id !== now.id);
    items[selected] = next;
    old.replaceWith(makeTile(next, selected));
    markPicked();
    select(selected);
  };

  /** One tile of the grid. */
  const makeTile = (item: PickerItem, i: number): HTMLElement => {
      const tile = doc.createElement("button");
      tile.type = "button";
      tile.className = "tile";
      tile.id = `tile-${i}`;
      tile.tabIndex = -1;
      tile.setAttribute("role", "option");
      // What it is, where from, its tags: in the card beside the picker, not on the tile.
      tile.setAttribute("aria-label", item.title ?? item.tags[0] ?? "reaction");
      if (item.why) tile.dataset.suggested = "true";
      if (item.sentHere) tile.dataset.sent = "true";
      const thumb = thumbs.get(item.contentHash);
      if (thumb) {
        const img = doc.createElement("img");
        img.src = thumb;
        img.dataset.still = thumb;
        img.alt = item.title ?? "reaction";
        img.draggable = false;
        tile.append(img);
      } else {
        const label = doc.createElement("div");
        label.className = "label";
        label.textContent = item.title ?? item.tags[0] ?? "reaction";
        tile.append(label);
      }
      // One corner for what is said about the picture: on a shelf, and VIDEO (GIF goes unsaid: nearly all are).
      const badge = [versionMark(item), tileBadge(item)].filter(Boolean).join(" ");
      if (item.shelves?.length || badge) {
        const corner = doc.createElement("span");
        corner.className = versionMark(item) ? "corner stay" : "corner";
        if (item.shelves?.length) {
          const dot = doc.createElement("span");
          dot.className = "shelf";
          dot.setAttribute("aria-hidden", "true");
          corner.append(dot);
        }
        if (badge) {
          const b = doc.createElement("span");
          b.className = "badge";
          b.textContent = badge;
          corner.append(b);
        }
        tile.append(corner);
      }
      if (item.sentHere) {
        const chip = doc.createElement("span");
        chip.className = "sent";
        chip.textContent = "↩ sent here";
        tile.append(chip);
      }
      // Keeps focus in the search box. Not on an animated tile: that would stop it being dragged.
      if (!item.animated) tile.addEventListener("mousedown", (e) => e.preventDefault());
      else {
        // Dragging a playing tile out drops the whole file, animation included, into the
        // reply box, another tab or another app. Only once its original is loaded:
        // dragstart cannot wait for the library.
        tile.draggable = true;
        tile.addEventListener("dragstart", (e) => {
          const got = previews.peek(item.id);
          if (!got || !e.dataTransfer) {
            e.preventDefault();
            status.textContent = "Hold on until it moves, then drag it.";
            return;
          }
          fillDrag(e.dataTransfer, got);
          const img = tile.querySelector("img, video");
          if (img) e.dataTransfer.setDragImage(img, 24, 24);
        });
        tile.addEventListener("dragend", (e) => {
          input.focus();
          if (e.dataTransfer?.dropEffect !== "none") void finish(item, "dragged");
        });
      }
      tile.addEventListener("pointerenter", () => {
        hovered = i;
        updateLive();
      });
      tile.addEventListener("pointerleave", () => {
        if (hovered === i) hovered = -1;
        updateLive();
      });
      const tick = doc.createElement("span");
      tick.className = "tick";
      tick.setAttribute("aria-hidden", "true");
      tile.append(tick);
      tile.addEventListener("click", (e) => {
        if (several() && (e.metaKey || e.ctrlKey || e.shiftKey || picked.length || (e.target as Element | null)?.closest?.(".tick"))) {
          e.preventDefault();
          if (e.shiftKey && selected >= 0) pickRun(selected, i);
          else togglePick(i);
          return;
        }
        select(i);
        void pick(clickAction(e));
      });
      return tile;
  };

  /** The next page, when the grid's end comes near: endless, typed or not. */
  const loadMore = async () => {
    if (loadingMore || !open || items.length >= total) return;
    loadingMore = true;
    const mine = seq;
    try {
      const response = (await deps.send({
        type: "gonnakeepthis/picker-search",
        text: lastQuery,
        limit: LIMIT,
        offset: items.length,
        have: [...thumbs.keys()],
        session,
        order,
        ...(around ? { around: { id: around.id, ...(around.door ? { only: around.door.id } : {}) } } : {}),
        ...(composer?.replyTo ? { replyTo: composer.replyTo.slice(0, 500) } : {}),
        ...(scope ? { scope } : {}),
        ...hostField(),
        ...chatField(),
        ...pageField(),
      })) as PickerSearchResponse | undefined;
      if (mine !== seq || !open || !response?.ok) return;
      for (const item of withVersions(response.items)) if ("thumb" in item) thumbs.set(item.contentHash, item.thumb);
      const seen = new Set(items.map((i) => i.id));
      const from = items.length;
      items = [...items, ...response.items.filter((i) => !seen.has(i.id))];
      total = response.total;
      appendTiles(from);
    } finally {
      loadingMore = false;
    }
    // A tall window may still show the end: keep going.
    if (open && items.length < total && nearEnd()) void loadMore();
  };
  const nearEnd = () => grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 160;

  /** Numbers the picked tiles in the order they will go. */
  const markPicked = () => {
    panel.toggleAttribute("data-several", !!several());
    grid.querySelectorAll<HTMLElement>(".tile[data-picked]").forEach((t) => {
      delete t.dataset.picked;
      const tick = t.querySelector(".tick");
      if (tick) tick.textContent = "";
    });
    picked.forEach((id, n) => {
      const at = items.findIndex((i) => i.id === id);
      const tile = at >= 0 ? grid.querySelector<HTMLElement>(`#tile-${at}`) : null;
      if (!tile) return;
      tile.dataset.picked = "true";
      const tick = tile.querySelector(".tick");
      if (tick) tick.textContent = String(n + 1);
    });
  };
  /** Adds a picture to (or takes it from) the ones going together. */
  const togglePick = (i: number, only: "add" | "toggle" = "toggle") => {
    const many = several();
    const item = items[i];
    if (!many || !item) return;
    const at = picked.indexOf(item.id);
    if (at >= 0) {
      if (only === "toggle") picked.splice(at, 1);
    } else if (!fitsSeveral(item, many)) {
      status.textContent = "A GIF or video goes on its own here.";
      return;
    } else if (picked.length >= many.max) {
      status.textContent = `${many.max} at most in one message here.`;
      return;
    } else picked.push(item.id);
    status.textContent = "";
    markPicked();
    select(i);
  };
  /** ⇧-click: everything from the selected tile to this one. */
  const pickRun = (from: number, to: number) => {
    const [a, b] = from <= to ? [from, to] : [to, from];
    for (let i = a; i <= b; i++) togglePick(i, "add");
    select(to);
  };
  const clearPicked = () => {
    picked = [];
    markPicked();
    describe(items[selected]);
    setHint();
  };

  const renderScopes = (chips: PickerScope[], current: string | undefined) => {
    scopeChips = chips;
    scope = chips.length ? current : undefined;
    scopeBar.hidden = !chips.length;
    scopeBar.textContent = "";
    for (const chip of chips) {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = chip.name;
      b.title = chip.id === "all" ? "Your library and every other one" : chip.id === "mine" ? "Only your own library" : `Only “${chip.name}”`;
      b.setAttribute("aria-pressed", String(chip.id === current));
      b.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the search box
      b.addEventListener("click", () => setScope(chip.id));
      scopeBar.append(b);
    }
  };
  const setScope = (next: string) => {
    if (next === scope) return;
    scope = next;
    clearTimeout(debounce);
    void search(input.value);
  };
  const cycleScope = (step: number) => {
    if (!scopeChips.length) return;
    const at = Math.max(0, scopeChips.findIndex((c) => c.id === scope));
    setScope(scopeChips[(at + step + scopeChips.length) % scopeChips.length]!.id);
  };

  const search = async (text: string) => {
    const mine = ++seq;
    searches++;
    lastQuery = text;
    const response = (await deps.send({
      type: "gonnakeepthis/picker-search",
      text,
      limit: LIMIT,
      have: [...thumbs.keys()],
      session,
      ...(orderAsked ? { order: orderAsked } : {}),
      ...(around ? { around: { id: around.id, ...(around.door ? { only: around.door.id } : {}) } } : {}),
      ...(composer?.replyTo ? { replyTo: composer.replyTo.slice(0, 500) } : {}),
      ...(scope ? { scope } : {}),
      ...hostField(),
      ...chatField(),
      ...pageField(),
    })) as PickerSearchResponse | undefined;
    if (mine !== seq || !open) return;
    if (!response?.ok) {
      status.textContent = response?.error ?? "The library did not answer.";
      return;
    }
    status.textContent = "";
    if (searches === 1) {
      suggestedFirst = !!response.suggested;
      libraryTotal = response.total;
    }
    for (const item of withVersions(response.items)) if ("thumb" in item) thumbs.set(item.contentHash, item.thumb);
    items = response.items;
    total = response.total;
    orderAsked = undefined;
    if (response.order) showOrder(response.order);
    picked = picked.filter((id) => items.some((i) => i.id === id));
    // Headings for the whole list: tiles further down get theirs as they load.
    sectionStarts = text.trim() ? new Map() : startsOf(response.sections, response.total);
    const hadChips = scopeChips.length > 0;
    renderScopes(response.scopes ?? [], response.scope);
    if (hadChips !== scopeChips.length > 0) setHint();
    count.textContent = text.trim()
      ? response.close
        ? `${response.total} close, none exact`
        : `${response.total} match${response.total === 1 ? "" : "es"}`
      : response.suggested
        ? "Picked for this reply"
        : "";
    closeMenu();
    render(text, response.total);
    // This session's answer is on screen (checks and speed tools wait for it).
    panel.dataset.shown = "true";
  };

  /** The menu's actions for this item: one made on this device has no web link of its own. */
  const menuActions = (): Action[] => MENU_ACTIONS.filter((a) => a !== "link" || !!items[selected]?.link);
  const openMenu = () => {
    menuIndex = 0;
    actions.hidden = false;
    actionButtons[1]!.hidden = !items[selected]?.link;
    highlightMenu();
    setHint();
    peek.hidden = true;
    place();
  };
  const closeMenu = () => {
    const was = menuIndex >= 0;
    menuIndex = -1;
    actions.hidden = true;
    setHint();
    if (was && peeking) drawPeek();
  };
  const highlightMenu = () =>
    actionButtons.forEach((b, i) => b.setAttribute("data-active", String(i === menuIndex)));

  const toast = (message: string) => {
    shadow.querySelector(".toast")?.remove();
    const el = doc.createElement("div");
    el.className = "toast";
    el.setAttribute("role", "status");
    el.textContent = message;
    const rect = anchorRect();
    el.style.top = `${Math.max(8, Math.round(rect ? rect.top - 36 : win.innerHeight * 0.15))}px`;
    el.style.left = `${Math.max(8, Math.round(rect ? rect.left : win.innerWidth / 2 - 100))}px`;
    shadow.append(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 2200);
  };

  const fetchFile = async (item: PickerItem, as: "png" | "original" | "video") => {
    const response = (await deps.send({ type: "gonnakeepthis/picker-file", id: item.id, as })) as PickerFileResponse | undefined;
    if (!response?.ok) throw new Error(response?.error ?? "The library did not answer.");
    return { blob: base64ToBlob(response.data, response.mimeType), name: response.name };
  };

  const countUse = (item: PickerItem, action: UsedAction) =>
    (
      deps.send({
        type: "gonnakeepthis/picker-used",
        id: item.id,
        ...(composerSite ? { site: composerSite.site } : deps.adapter ? { site: deps.adapter.site } : {}),
        ...(composer?.replyTo ? { replyTo: composer.replyTo.slice(0, 500) } : {}),
        action,
        text: lastQuery.slice(0, 500),
        shownRank: items.indexOf(item) + 1,
        host: hostName(),
        ...chatField(),
      }) as Promise<PickerUsedResponse | undefined>
    ).catch(() => undefined);

  /** The pictures picked to go together, into the box one after another, in order. */
  const sendSeveral = async () => {
    if (busy || !composerSite) return;
    const chosen = picked.map((id) => items.find((i) => i.id === id)).filter((i): i is PickerItem => !!i);
    if (!chosen.length) return;
    busy = true;
    status.textContent = "";
    let done = 0;
    try {
      for (const item of chosen) {
        const { blob } = await fetchFile(item, "original");
        const result = await composerSite.insertIntoComposer(blob, composer);
        if (result.status !== "inserted") {
          insertFailed = true;
          insertProblem = result.reason;
          status.textContent = done ? `${done} of ${chosen.length} are in the box; the next was refused: ${result.reason}.` : `Could not put them in the box: ${result.reason}.`;
          picked = picked.slice(done);
          markPicked();
          return;
        }
        done++;
      }
      for (const item of chosen.slice(1)) await countUse(item, "inserted");
      picked = [];
      await finish(chosen[0]!, "inserted", "", chosen.length);
    } catch (error) {
      status.textContent = `${moment("couldNot")}: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy = false;
    }
  };

  /** An action from a key, a click or the ⋯ list. */
  const runAction = (action: ItemAction) => {
    if (action === "favourite" || action === "unkeep") return;
    // The key map's file key needs an extension page.
    if (action === "file" || action === "around") return;
    if (action === "peek") return togglePeek();
    if (action === "version") return flip(1);
    if (action === "open") {
      const item = items[selected];
      if (!item || !deps.openItem) return;
      deps.openItem(item.id);
      outcome = "clicked-away"; // left for the library without picking
      picker.close();
      return;
    }
    if (action === "send" && picked.length) return void sendSeveral();
    void pick(action);
  };

  const pick = async (requested: Action) => {
    const item = items[selected];
    if (!item || busy) return;
    let action = requested;
    if (action === "link" && !item.link) {
      // Its source is what it was made from; copying that would send someone else's picture.
      status.textContent = `${NO_LINK} Download it, or drag the tile into the reply.`;
      return;
    }
    // The clipboard only takes a still, so a moving picture gets the menu (download, link, drag) instead.
    const plan = action === "send" ? sendPlan(item, placeFor(item)) : action === "copy" ? copyPlan(item, placeFor(item)) : undefined;
    if (plan === "menu") {
      openMenu();
      return;
    }
    busy = true;
    status.textContent = "";
    try {
      if (plan === "video" && composerSite) {
        // The site would make a pasted GIF still: a short video made here keeps it moving.
        const made = await fetchFile(item, "video").catch((error: unknown) => error as Error);
        if (made instanceof Error) {
          // Never the flattened GIF instead: the link, else the menu, with why.
          deps.diary?.({ kind: "problem", where: "picker", what: `gif as video: ${made.message}`.slice(0, 160), ...hostField() });
          if (item.link) {
            await clipboard.writeText(item.link);
            return finish(item, "link", ` (no video: ${made.message})`);
          }
          openMenu();
          status.textContent = `Could not make it a video: ${made.message}`;
          return;
        }
        const result = await composerSite.insertIntoComposer(made.blob, composer);
        if (result.status === "inserted") return finish(item, "inserted", ", as a video");
        insertFailed = true;
        insertProblem = result.reason;
        openMenu();
        status.textContent = `Could not put it in the box: ${result.reason}.`;
        return;
      }
      if (plan === "link" && action === "send") action = "link";
      if (plan === "insert" && composerSite) {
        const { blob } = await fetchFile(item, "original");
        const result = await composerSite.insertIntoComposer(blob, composer);
        if (result.status === "inserted") return finish(item, "inserted");
        insertFailed = true;
        insertProblem = result.reason;
        console.info("GonnaKeepThis: could not insert", composerSite.site, result.reason);
        deps.diary?.({ kind: "problem", where: "picker", what: `send on ${composerSite.site}: ${result.reason}`.slice(0, 160), ...hostField() });
        if (item.animated) {
          openMenu();
          status.textContent = `Could not put it in the box: ${result.reason}.`;
          return;
        }
      }
      if (action === "send" || action === "copy") {
        if (clipboard.copyStill) await clipboard.copyStill(item.id);
        // Started before any await, so the key press still counts as the user's gesture.
        else await clipboard.writeImage(fetchFile(item, "png").then((f) => f.blob));
        const why = insertProblem && requested === "send" ? ` (the box refused it: ${insertProblem})` : "";
        await finish(item, "copied", why);
      } else if (action === "download") {
        const { blob, name } = await fetchFile(item, "original");
        download(blob, name);
        await finish(item, "downloaded");
      } else {
        await clipboard.writeText(item.link!);
        await finish(item, "link");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      status.textContent = `${moment("couldNot")}: ${message}`;
      deps.diary?.({ kind: "problem", where: "picker", what: message.slice(0, 160), ...hostField() });
    } finally {
      busy = false;
    }
  };

  const finish = async (item: PickerItem, done: UsedAction, more = "", howMany = 1) => {
    pickedRank = items.indexOf(item) + 1;
    outcome = done;
    await countUse(item, done);
    picker.close();
    toast(doneText(done, undefined, howMany) + more);
  };

  const MENU_ACTIONS: Action[] = ["download", "link"];

  const onKeyDown = (e: KeyboardEvent) => {
    // Keep the site's own shortcuts out of it.
    e.stopPropagation();
    if (e.isComposing) return;
    if (menuIndex >= 0) {
      if (e.key === "Escape") closeMenu();
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") menuIndex = Math.min(menuIndex + 1, menuActions().length - 1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") menuIndex = Math.max(menuIndex - 1, 0);
      else if (e.key === "Enter") void pick(menuActions()[menuIndex]!);
      else if (e.key.length === 1 || e.key === "Backspace") {
        closeMenu();
        return; // let the character reach the search box
      } else return;
      e.preventDefault();
      highlightMenu();
      return;
    }
    if (e.key === "Shift" || e.key === "Alt" || e.key === "Meta" || e.key === "Control") {
      held = heldOf(e);
      setHint();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // One thing at a time: an open list, then the pictures picked, then the picker.
      if (closePops()) return;
      if (peeking) return togglePeek(false);
      if (around) return leaveAround();
      if (picked.length) return clearPicked();
      outcome = "escaped";
      picker.close();
      return;
    }
    closePops();
    // ⇧ + arrows pick a run, where the box takes several.
    if (several() && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && /^Arrow/.test(e.key) && selected >= 0) {
      e.preventDefault();
      togglePick(selected, "add");
      togglePick(moveSelection(selected, e.key, items.length, COLUMNS, [...sectionStarts.keys()].filter((i) => i < items.length)), "add");
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      cycleScope(e.shiftKey ? -1 : 1);
      return;
    }
    // Nothing kept anywhere: Enter goes to keep something (the first of the two buttons).
    if (e.key === "Enter" && !items.length && startShown && deps.goTo) {
      e.preventDefault();
      outcome = "clicked-away";
      picker.close();
      deps.goTo("keep");
      return;
    }
    const key = pickerKey(e, { selected, count: items.length, columns: COLUMNS, starts: [...sectionStarts.keys()].filter((i) => i < items.length) }, placeFor(items[selected]), input);
    if (!key) return;
    e.preventDefault();
    if ("move" in key) {
      select(key.move);
      return;
    }
    if (key.act === "version") return flip(e.key === "ArrowLeft" ? -1 : 1);
    runAction(key.act);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const now = heldOf(e);
    if (now.mod !== held.mod || now.shift !== held.shift || now.alt !== held.alt) {
      held = now;
      setHint();
    }
  };

  const stop = (e: Event) => e.stopPropagation();

  const onInput = () => {
    if (around) {
      around = undefined;
      showAround();
    }
    clearTimeout(debounce);
    const text = input.value;
    debounce = setTimeout(() => void search(text), 70);
  };

  // A click elsewhere means the user moved on: close without pulling focus
  // back into the reply box, so the click lands where they aimed.
  const onOutside = (e: Event) => {
    if (open && !e.composedPath().includes(host)) {
      restoreFocus = null;
      outcome = "clicked-away";
      picker.close();
    }
  };
  const onViewport = () => place();

  input.addEventListener("keydown", onKeyDown);
  input.addEventListener("keyup", onKeyUp);
  input.addEventListener("blur", () => {
    if (!holding()) return;
    held = NOTHING_HELD;
    setHint();
  });
  grid.addEventListener("scroll", () => nearEnd() && void loadMore(), { passive: true });
  for (const b of [orderButton, moreButton]) b.addEventListener("mousedown", (e) => e.preventDefault()); // focus stays in the search box
  orderButton.addEventListener("click", () => (orderMenu.hidden ? (closePops(), openOrder()) : closePops()));
  moreButton.addEventListener("click", () => (moreMenu.hidden ? (closePops(), openMore()) : closePops()));
  input.addEventListener("input", onInput);
  // Bubbling from the shadow root, these would reach the page's handlers.
  for (const type of ["keydown", "keyup", "keypress", "input", "beforeinput"]) host.addEventListener(type, stop);
  actionButtons.forEach((b, i) => {
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => void pick(MENU_ACTIONS[i]!));
  });

  // The add-on's own pages (the welcome page's reply box) are no site: no host, nothing remembered per site.
  const hostName = () => (/^https?:/.test(win.location.protocol) ? win.location.hostname.replace(/^www\./, "").slice(0, 80) : "");
  const hostField = () => (hostName() ? { host: hostName() } : {});
  const pageField = () => (/^https?:/.test(win.location.href) ? { page: win.location.href.slice(0, 2000) } : {});
  const chatField = () => {
    try {
      return { chat: conversationKey(new URL(win.location.href)) };
    } catch {
      return {};
    }
  };
  const report = (how: Outcome) =>
    deps.diary?.({
      kind: "picker",
      ...hostField(),
      composer: composerKind,
      insertable: !!composer?.insertable,
      replyTo: !!composer?.replyTo,
      suggested: suggestedFirst,
      total: libraryTotal,
      searches,
      // Whether the pick (or the close) came from typed words, not from the first screen.
      typed: !!lastQuery.trim(),
      words: lastQuery.trim().split(/\s+/).filter(Boolean).length,
      ms: Math.max(0, Date.now() - openedAt),
      outcome: how,
      ...(pickedRank ? { rank: pickedRank } : {}),
      ...(insertFailed ? { insertFailed } : {}),
    });

  const picker: Picker = {
    get isOpen() {
      return open;
    },
    say,
    open() {
      if (open) return;
      if (noteWaiting) {
        note.hidden = false;
        noteWaiting = false;
      }
      const siteComposer = deps.adapter?.findComposer?.(doc);
      const otherComposer = siteComposer ? undefined : deps.fallback?.findComposer?.(doc);
      composer = siteComposer ?? otherComposer ?? genericComposer(doc);
      composerSite = siteComposer ? deps.adapter : otherComposer ? deps.fallback : undefined;
      composerKind = siteComposer ? "site" : composer ? "generic" : "none";
      setHint();
      restoreFocus = composer?.element ?? deepActiveElement(doc);
      if (!host.isConnected) doc.documentElement.append(host);
      clearTimeout(toastTimer);
      shadow.querySelector(".toast")?.remove();
      open = true;
      session = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      scope = undefined;
      openedAt = Date.now();
      searches = 0;
      lastQuery = "";
      suggestedFirst = false;
      libraryTotal = 0;
      outcome = undefined;
      pickedRank = undefined;
      insertFailed = false;
      insertProblem = undefined;
      picked = [];
      held = NOTHING_HELD;
      total = 0;
      delete panel.dataset.shown;
      panel.hidden = false;
      status.textContent = "";
      closeMenu();
      input.value = lastText;
      input.focus({ preventScroll: true });
      input.select();
      place();
      doc.addEventListener("pointerdown", onOutside, true);
      win.addEventListener("resize", onViewport);
      doc.addEventListener("scroll", onViewport, { capture: true, passive: true });
      void search(lastText);
    },
    close() {
      if (!open) return;
      open = false;
      // The page's note says its piece once.
      note.hidden = true;
      report(outcome ?? "escaped");
      lastText = input.value;
      clearTimeout(debounce);
      clearTimeout(playTimer);
      if (liveTile) still(liveTile);
      liveTile = undefined;
      hovered = -1;
      cards.hide();
      previews.clear();
      panel.hidden = true;
      // The Peek stays on for next time; what it showed, and any door, go with the picker.
      peek.hidden = true;
      around = undefined;
      showAround();
      doors.clear();
      closeMenu();
      closePops();
      doc.removeEventListener("pointerdown", onOutside, true);
      win.removeEventListener("resize", onViewport);
      doc.removeEventListener("scroll", onViewport, true);
      if (restoreFocus instanceof HTMLElement && restoreFocus.isConnected) restoreFocus.focus({ preventScroll: true });
      restoreFocus = null;
    },
    toggle() {
      if (open) {
        outcome ??= "toggled";
        picker.close();
      } else picker.open();
    },
    destroy() {
      picker.close();
      cards.destroy();
      clearTimeout(toastTimer);
      host.remove();
    },
  };
  return picker;
}
