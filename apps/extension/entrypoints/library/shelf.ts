import { extras } from "#gk-extras";
import type { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import type { Shelf } from "../../lib/extras/types";
import { getStorage } from "../../lib/storage";

/**
 * Which library this page shows: the person's own, or one shelf a build's
 * extras bring (lib/extras/types.ts ShelfExtras; `library.html?shelf=<id>`).
 * Fixed for the page's life; switching is a navigation, so every module
 * reads the same store without wiring. The public edition has no shelves:
 * this is always the person's own library there.
 */
let shelves: readonly Shelf[] = [];
let current: Shelf | undefined;

export async function initShelf(): Promise<void> {
  const { id, address } = shelfAddress(location.search);
  if (address !== undefined) history.replaceState(history.state, "", `${location.pathname}${address}${location.hash}`);
  shelves = (await extras.shelves?.list?.().catch(() => [])) ?? [];
  current = id ? shelves.find((s) => s.id === id) : undefined;
}

/**
 * The shelf an address names. Addresses written before shelves had this
 * name say `?pack=<id>` (open and restored tabs, bookmarks, the GIF maker's
 * links), and must still open that shelf, never the own library with its
 * edit rights. `address`: the same query in today's words, when it changed.
 */
export function shelfAddress(search: string): { id: string | undefined; address?: string } {
  const q = new URLSearchParams(search);
  const id = q.get("shelf") ?? q.get("pack") ?? undefined;
  if (!q.has("pack")) return { id };
  q.delete("pack");
  if (id !== undefined) q.set("shelf", id);
  const s = q.toString();
  return { id, address: s ? `?${s}` : "" };
}

/** Every shelf besides the own library, as the chips show them. */
export const shelfList = (): readonly Shelf[] => shelves;
/** The shelf on show, if it isn't the own library. */
export const currentShelf = (): Shelf | undefined => current;

/** The store behind this page: a shelf keeps favourites, notes and uses on this device. */
export function shelfStorage(): LocalStorageProvider {
  const library = extras.shelves?.library;
  return current && library ? library(current.id, { readOnly: current.readOnly }) : getStorage();
}

export function shelfHref(id?: string): `library.html${string}` {
  return id ? `library.html?shelf=${encodeURIComponent(id)}` : "library.html";
}

/** Tells the shelf an edit here happened, so it goes on to others without waiting for a timer. */
export function shelfChanged(id: string, delayMs = 4000): void {
  extras.shelves?.changed?.(id, delayMs);
}
