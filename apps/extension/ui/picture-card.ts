/**
 * The picture card (ui/hovercard.ts, kind "card"): a picture's bigger view,
 * its facts, tags and keys, drawn the same in the in-page picker, the popup,
 * the sidebar and the library. Plain DOM: the in-page picker has no React.
 *
 * What a tile no longer says lives here (where it came from, how big, when
 * kept, how often used, its tags); what you need to choose it stays on the
 * tile (the picture, the selection, VIDEO, "sent here", the tick).
 */
import { openOnPurpose } from "./video-sound";
import type { PickerItem } from "../lib/picker/messages";
import { typeBadge } from "../lib/picker/tile";
import { timeAgo } from "./time";

export interface PictureFacts {
  mimeType: string;
  animated: boolean;
  bytes?: number;
  width?: number;
  height?: number;
  durationMs?: number;
  /** Where it came from, as the site names it: "r/funny". */
  place?: string;
  made?: "cut" | "edit";
  keptAt?: string;
  uses?: number;
  lastUsedAt?: string;
  /** Who read it, or why nobody did ("Gemini read it · 3 Dec"). Only while an AI that is somewhere else is connected. */
  ai?: string;
}

export interface PictureCardSpec {
  title?: string;
  /** The bigger view: a still, or the moving picture the tile is showing. */
  view?: { src: string; video?: boolean; alt?: string; /** Opened on purpose (the Peek): controls and sound, as the big view. */ open?: boolean };
  facts: PictureFacts;
  tags?: readonly string[];
  why?: string;
  shelves?: readonly string[];
  keys?: readonly { word: string; key: string }[];
  /** At most one or two, such as "3 from this post": the card's only controls. */
  links?: readonly { text: string; run: () => void }[];
}

/** "1.2 MB", "84 KB". */
export const formatSize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

const KIND_WORDS = { VIDEO: "Video", GIF: "GIF", ANIM: "Moving picture", "": "Still" } as const;

/** The card's facts, label and value, in the order they read. */
export function factRows(f: PictureFacts, now = Date.now()): [string, string][] {
  const rows: [string, string][] = [];
  const seconds = f.durationMs && f.durationMs > 0 ? `${(f.durationMs / 1000).toFixed(f.durationMs < 10_000 ? 1 : 0)} s` : "";
  // How big the file is decides whether a site takes it; its pixels don't.
  rows.push(["Kind", [KIND_WORDS[typeBadge(f)], seconds, f.bytes ? formatSize(f.bytes) : ""].filter(Boolean).join(" · ")]);
  const from = f.made === "cut" ? "Made here" : f.made === "edit" ? "AI edit, made here" : f.place;
  if (from) rows.push(["From", from]);
  if (f.keptAt) rows.push(["Kept", timeAgo(f.keptAt, now)]);
  if (f.uses !== undefined) {
    const times = f.uses === 0 ? "not yet" : `${f.uses} ${f.uses === 1 ? "time" : "times"}`;
    rows.push(["Used", f.uses && f.lastUsedAt ? `${times} · last ${timeAgo(f.lastUsedAt, now)}` : times]);
  }
  if (f.ai) rows.push(["AI", f.ai]);
  return rows;
}

/** The card's contents, for hover cards' `{ kind: "card", node }`. */
export function pictureCard(doc: Document, spec: PictureCardSpec, now = Date.now()): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const add = <K extends keyof HTMLElementTagNameMap>(parent: Node, tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  if (spec.view) {
    const view = add(frag, "div", "gk-hc-view");
    if (spec.view.video) {
      const v = add(view, "video");
      v.src = spec.view.src;
      if (spec.view.open) openOnPurpose(v);
      else {
        v.muted = true;
        v.loop = true;
        v.autoplay = true;
        v.playsInline = true;
        void v.play?.()?.catch?.(() => undefined);
      }
    } else {
      const img = add(view, "img");
      img.src = spec.view.src;
      img.alt = spec.view.alt ?? "";
      img.draggable = false;
    }
  }
  if (spec.title) add(frag, "h3", undefined, spec.title);
  if (spec.why) add(frag, "p", "gk-hc-why", `Suggested: ${spec.why}`);
  const dl = add(frag, "dl");
  for (const [label, value] of factRows(spec.facts, now)) {
    add(dl, "dt", undefined, label);
    add(dl, "dd", undefined, value);
  }
  if (spec.shelves?.length) {
    add(dl, "dt", undefined, "Also in");
    add(dl, "dd", undefined, spec.shelves.join(", "));
  }
  if (spec.tags?.length) add(frag, "div", "gk-hc-tags", spec.tags.map((t) => `#${t}`).join("  "));
  for (const link of spec.links ?? []) {
    const b = add(frag, "button", "gk-hc-link", link.text);
    b.type = "button";
    b.addEventListener("click", link.run);
  }
  if (spec.keys?.length) {
    const keys = add(frag, "div", "gk-hc-keys");
    // One line per action: "Copy ↵ / Ctrl+C", never Copy twice.
    const merged = new Map<string, string[]>();
    for (const k of spec.keys) merged.set(k.word, [...(merged.get(k.word) ?? []), k.key]);
    for (const k of [...merged].map(([word, list]) => ({ word, key: list.join(" / ") }))) {
      add(keys, "span", undefined, k.word);
      add(keys, "span", undefined, k.key);
    }
  }
  return frag;
}

/** A picker's picture as a card: the pickers' tiles and the popup's both draw it. */
export function pickerItemCard(item: PickerItem, view?: PictureCardSpec["view"], keys?: PictureCardSpec["keys"]): PictureCardSpec {
  const { facts } = item;
  return {
    ...(item.title ? { title: item.title } : {}),
    ...(view ? { view } : {}),
    facts: {
      mimeType: item.mimeType,
      animated: item.animated,
      ...(item.place ? { place: item.place } : {}),
      ...(item.made ? { made: item.made } : {}),
      ...(facts
        ? {
            bytes: facts.bytes,
            ...(facts.width ? { width: facts.width } : {}),
            ...(facts.height ? { height: facts.height } : {}),
            ...(facts.durationMs ? { durationMs: facts.durationMs } : {}),
            keptAt: facts.keptAt,
            uses: facts.uses,
            ...(facts.lastUsedAt ? { lastUsedAt: facts.lastUsedAt } : {}),
            ...(facts.ai ? { ai: facts.ai } : {}),
          }
        : {}),
    },
    tags: item.tags,
    ...(item.why ? { why: item.why } : {}),
    ...(item.shelves?.length ? { shelves: item.shelves } : {}),
    ...(keys?.length ? { keys } : {}),
  };
}
