/**
 * What a picker tile is and does, the same in every picker: the in-page one
 * (lib/picker/overlay.ts, plain DOM in a shadow root) and the toolbar popup
 * and sidebar (ui/Finder.tsx, React). Each draws its own tiles; what they
 * show, what a key or click does with them and what they say afterwards
 * comes from here, so the two cannot drift apart again.
 *
 * No UI and no extension APIs in here: the in-page picker is injected on
 * every shortcut press, and its script size is its open time.
 */
import type { FinderSection, PickerItem } from "./messages";
import { SECTION_TEXT } from "../../ui/sections";
import { addedByTail } from "../../ui/added-words";
import { type ItemAction, HINT_WORDS, KEYMAP, comboLabel, isMacPlatform } from "../../ui/keymap";

/** What a picker can do where it is open. */
export interface PickerPlace {
  /** The reply box here takes this picture (the in-page picker beside a box that accepts its type). */
  inserts: boolean;
  /** A moving picture can't go through the clipboard; the picker offers Download or Copy link in a small menu. */
  menu: boolean;
  /** ⌘/Ctrl+Enter opens the picture in the library. */
  opens: boolean;
  /** A folder copy of this picture can be shown (extension pages only). */
  file: boolean;
  /** What the site here does with a pasted file (adapter SendHabits), beside its reply box. */
  sends?: { name: string; gif?: "whole" | "still"; maxBytes?: number };
  /** A reply box is here but takes no pictures of this kind (a community without GIFs). */
  refuses?: string;
}

/**
 * What Send does with a picture here: put it in the reply box, put it in as
 * a short video (a GIF where the site would make it still), copy the still,
 * copy the link of a moving one, offer the menu, or (a GIF made on this
 * device, which has no web link and can't be copied moving) open it.
 */
export type Plan = "insert" | "video" | "copy" | "link" | "menu" | "open";

/** ⌘/Ctrl+C: what copying this picture means here. */
export function copyPlan(item: PickerItem, place: Pick<PickerPlace, "menu">): Exclude<Plan, "insert"> {
  if (!item.animated) return "copy";
  if (place.menu) return "menu";
  return item.link ? "link" : "open";
}

/** Too big for the box here: the site would refuse the file. */
export const tooBig = (item: PickerItem, place: Pick<PickerPlace, "sends">) =>
  !!place.sends?.maxBytes && (item.facts?.bytes ?? 0) > place.sends.maxBytes;

/**
 * ↵: into the reply box where it takes it whole; as a short video where the
 * site would turn a GIF still; its link where the box refuses it or it is
 * too big; else what copying it means. Never a quietly flattened GIF.
 */
export function sendPlan(item: PickerItem, place: Pick<PickerPlace, "inserts" | "menu" | "sends" | "refuses">): Plan {
  if (place.inserts) {
    if (tooBig(item, place)) return item.link ? "link" : "menu";
    if (item.mimeType === "image/gif" && place.sends?.gif === "still") return "video";
    return "insert";
  }
  if (place.refuses && item.animated && item.link) return "link";
  return copyPlan(item, place);
}

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/**
 * Why ↵ does not put this picture in whole here, said before the pick; empty
 * when it does (or when there is no box).
 */
export function sendNote(item: PickerItem | undefined, place: Pick<PickerPlace, "inserts" | "menu" | "sends" | "refuses">): string {
  if (!item) return "";
  const plan = sendPlan(item, place);
  const name = place.sends?.name ?? "This site";
  if (place.inserts && tooBig(item, place))
    return `${megabytes(item.facts!.bytes)} is more than ${name} takes (${megabytes(place.sends!.maxBytes!)})${plan === "link" ? ", so its link goes instead" : ""}.`;
  if (plan === "video") return `${name} turns pasted GIFs still, so it goes as a short video.`;
  if (place.refuses) return plan === "link" ? `${upperFirst(place.refuses)}, so its link goes instead.` : `${upperFirst(place.refuses)}.`;
  return "";
}

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The word the hint row puts next to ↵. */
export const sendWord = (item: PickerItem | undefined, place: Pick<PickerPlace, "inserts" | "menu" | "sends" | "refuses">): "send" | "open" =>
  item && sendPlan(item, place) === "open" ? "open" : "send";

/** The actions the hint row lists for the selected picture, in order. */
export function hintActions(item: PickerItem | undefined, place: PickerPlace, hasFile = false): ItemAction[] {
  const opensAnyway = !!item && sendPlan(item, place) === "open";
  return [
    "send",
    ...(opensAnyway ? [] : (["copy"] as const)),
    ...(place.opens && !opensAnyway ? (["open"] as const) : []),
    "download",
    ...(item?.link ? (["link"] as const) : []),
    ...(place.file && hasFile ? (["file"] as const) : []),
    ...(item?.versions ? (["version"] as const) : []),
    ...(item ? (["peek"] as const) : []),
  ];
}

/**
 * A click on a tile: Alt copies the link, a plain click sends. ⌘/Ctrl and
 * Shift belong to picking several, where the box takes several; elsewhere
 * they send like a plain click (Download is ⇧↵ and the ⋯ list).
 */
export const clickAction = (e: { altKey: boolean }): "send" | "link" => (e.altKey ? "link" : "send");

/** What ↵ does with this picture here, as the footer names it. */
export function enterWord(item: PickerItem, place: Pick<PickerPlace, "inserts" | "menu" | "sends" | "refuses">): string {
  switch (sendPlan(item, place)) {
    case "insert":
      return "Send";
    case "video":
      return "Send as video";
    case "copy":
      return "Copy";
    case "link":
      return "Copy link";
    case "menu":
      return "Options";
    case "open":
      return "Open";
  }
}

/** The modifier keys held down right now. */
export interface Held {
  mod: boolean;
  shift: boolean;
  alt: boolean;
}
export const NOTHING_HELD: Held = { mod: false, shift: false, alt: false };
export const heldOf = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): Held => ({ mod: e.metaKey || e.ctrlKey, shift: e.shiftKey, alt: e.altKey });
const holding = (h: Held) => h.mod || h.shift || h.alt;

export interface FooterKey {
  key: string;
  word: string;
  action: ItemAction;
}

const upper = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The keys the footer shows for the selected picture: just what ↵ does; while
 * ⇧, ⌥ or ⌘ is held, what the keys with exactly those modifiers do instead.
 * Nothing selected, nothing to press. The full list is the ⋯ menu (`moreKeys`).
 */
export function footerKeys(item: PickerItem | undefined, place: PickerPlace, held: Held = NOTHING_HELD, hasFile = false, mac = isMacPlatform()): FooterKey[] {
  if (!item) return [];
  if (!holding(held)) return [{ key: "↵", word: enterWord(item, place), action: "send" }];
  return hintActions(item, place, hasFile).flatMap((action) => {
    const c = KEYMAP[action].picker?.[0];
    if (!c || action === "send" || !!c.mod !== held.mod || !!c.shift !== held.shift || !!c.alt !== held.alt) return [];
    return [{ key: comboLabel(c, mac), word: upper(HINT_WORDS[action]), action }];
  });
}

/** The ⋯ list: every action this picture has here, with its key, ↵ named for what it does. */
export function moreKeys(item: PickerItem | undefined, place: PickerPlace, hasFile = false, mac = isMacPlatform()): FooterKey[] {
  if (!item) return [];
  return hintActions(item, place, hasFile).flatMap((action) => {
    const c = KEYMAP[action].picker?.[0];
    if (!c) return [];
    return [{ key: comboLabel(c, mac), word: action === "send" ? enterWord(item, place) : upper(HINT_WORDS[action]), action }];
  });
}

/** The orders every picker offers, as the sort menu names them. */
export const ORDER_WORDS = { top: "Top", newest: "Newest", "most-used": "Most used", "last-used": "Last used" } as const;
export type Order = keyof typeof ORDER_WORDS;

/**
 * The one mark a picker tile carries for its kind: VIDEO, since a video
 * travels differently. Nearly everything kept is a GIF, so GIF goes
 * unsaid on the tile; the selected tile moves, and the footer names it.
 */
export const tileBadge = (media: { mimeType: string; animated: boolean }): "VIDEO" | "" => (typeBadge(media) === "VIDEO" ? "VIDEO" : "");

/** The footer's facts for a picture: its kind (when it moves), which version it is, and where it came from. */
export function factsOf(item: PickerItem): string {
  const mark = versionMark(item);
  return [typeBadge(item), mark && `${item.version ?? "version"} ${mark}`, item.place].filter(Boolean).join(" · ");
}

/** Where a tile that stands for several versions is among them, for its corner: "2/3"; empty for a picture on its own. */
export function versionMark(item: PickerItem): string {
  const at = item.versions?.findIndex((v) => v.id === item.id) ?? -1;
  return item.versions && at >= 0 ? `${at + 1}/${item.versions.length}` : "";
}

/** The version `step` away from the one a tile shows, carrying the others along; undefined for a picture on its own. */
export function flipVersion(item: PickerItem, step: 1 | -1): PickerItem | undefined {
  const all = item.versions;
  if (!all || all.length < 2) return undefined;
  const at = Math.max(0, all.findIndex((v) => v.id === item.id));
  return { ...all[(at + step + all.length) % all.length]!, versions: all };
}

/** Every picture an answer carries: the tiles and the versions under them (their thumbnails come along). */
export const withVersions = (items: readonly PickerItem[]): PickerItem[] => items.flatMap((i) => [i, ...(i.versions ?? [])]);

/**
 * How many pictures this reply box takes in one message, and of what kind;
 * undefined where it takes one (a Reddit comment, the popup). Picking several
 * is offered only then.
 */
export function severalHere(composer: { insertable: boolean; several?: { max: number; stillsOnly?: boolean } } | undefined, inserts: boolean): { max: number; stillsOnly?: boolean } | undefined {
  return composer?.insertable && inserts && composer.several && composer.several.max > 1 ? composer.several : undefined;
}

/** Whether `item` may join the pictures picked to go together here. */
export const fitsSeveral = (item: PickerItem, several: { stillsOnly?: boolean }) => !several.stillsOnly || !item.animated;

/** The corner badge of a moving picture; empty for a still. */
export function typeBadge(media: { mimeType: string; animated: boolean }): "VIDEO" | "GIF" | "ANIM" | "" {
  if (media.mimeType.startsWith("video/")) return "VIDEO";
  if (!media.animated) return "";
  return media.mimeType === "image/gif" ? "GIF" : "ANIM";
}

/** The tooltip of a tile: what it is, where it came from, why it is here. */
export function tileTitle(item: PickerItem): string {
  return [
    item.why ? `Suggested: ${item.why}` : "",
    [item.title, item.place].filter(Boolean).join(" · "),
    item.tags.join(", "),
    item.shelves?.length ? `In ${item.shelves.join(", ")}${addedByTail(item.addedBy)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Where each section starts in a list of `count` items (nothing typed), and which section it is. */
export function sectionStarts(sections: readonly FinderSection[] | undefined, count: number): Map<number, FinderSection["id"]> {
  const starts = new Map<number, FinderSection["id"]>();
  let at = 0;
  for (const s of sections ?? []) {
    if (at < count && s.count > 0) starts.set(at, s.id);
    at += s.count;
  }
  return starts;
}

export const sectionTitle = (id: FinderSection["id"]) => SECTION_TEXT[id].title;
export const sectionHint = (id: FinderSection["id"]) => SECTION_TEXT[id].hint;
/** The same, as its help card says it: a sentence. */
export const sectionHelp = (id: FinderSection["id"]) => {
  const hint = SECTION_TEXT[id].hint;
  return `${hint.charAt(0).toUpperCase()}${hint.slice(1)}.`;
};

/**
 * An empty grid: nothing kept yet, or nothing for these words, filters or
 * scope. "Nothing kept yet" only when it is true of everything here: a
 * picker narrowed to your own pictures or one shelf may hide the others.
 * `scope` is the picker's ("all", "mine" or a shelf id; see lib/picker/scopes.ts).
 */
export function emptyText(text: string, total: number, filtered = false, scope?: string): { title: string; hint: string; start?: true } {
  const words = text.trim();
  if (words) return { title: `Nothing for “${words}”.`, hint: SEARCH_TIP };
  if (filtered) return { title: "Nothing with these filters.", hint: "Clear a chip to see more." };
  if (!total && scope === "mine") return { title: "Nothing of your own yet.", hint: "Your other libraries are under All." };
  if (!total && scope && scope !== "all") return { title: "Nothing in this library yet.", hint: "Everything else is under All." };
  return total ? { title: "Nothing here.", hint: "" } : { title: "Nothing kept yet.", hint: "Keep pictures on Reddit, or bring in the pile you already have.", start: true };
}

/**
 * What a search looks through, said once where people type (the picker's
 * empty result, the welcome page): the words on the picture, the post and
 * comments around it, and what was typed before picking it.
 */
export const SEARCH_TIP_PLACEHOLDER = "What it says, or what you're answering";

/** Where an empty library's two buttons lead: a place to keep from, and the library's import. */
export const START_PAGES = { keep: "https://www.reddit.com/r/reactiongifs/", import: "/library.html#import" } as const;

export const SEARCH_TIP = "Type what the picture says, or what you're answering.";

/** "⌘V" on a Mac, "Ctrl+V" elsewhere. */
export const pasteKey = (mac = isMacPlatform()) => comboLabel({ key: "v", mod: true }, mac);

/** What a picker says once a pick is done. */
export function doneText(how: "inserted" | "copied" | "link" | "downloaded" | "dragged", mac = isMacPlatform(), count = 1): string {
  switch (how) {
    case "inserted":
      return count > 1 ? `${count} in the reply box` : "In the reply box";
    case "copied":
      return `Copied. Paste with ${pasteKey(mac)}`;
    case "link":
      return `Link copied. Paste with ${pasteKey(mac)}`;
    case "downloaded":
      return "Downloaded";
    case "dragged":
      return "Dropped the whole file";
  }
}

/** Why a moving picture's link was copied instead of the picture. */
export const LINK_NOT_GIF = "A GIF can't go through the clipboard and keep moving, so its link is copied.";

/** A picture made on this device has no web link: its source is what it was made from. */
export const NO_LINK = "You made this one, so it has no web link.";
