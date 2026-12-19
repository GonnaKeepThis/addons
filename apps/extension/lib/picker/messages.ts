import { z } from "zod";

/**
 * The picker runs in the page (a content script), where the library's
 * IndexedDB is out of reach, so it asks the background worker for results
 * and files. Chrome's messaging is JSON, so pictures travel as base64.
 */

/** One search result, as much as the picker shows. */
export interface PickerItem {
  id: string;
  contentHash: string;
  mimeType: string;
  animated: boolean;
  title?: string;
  /** Where it came from, as the site names it: "r/funny", "Bluesky". */
  place?: string;
  /** User tags first, then AI intents and tags. */
  tags: string[];
  originalMediaUrl: string;
  permalink: string;
  /**
   * The address of this very file, to copy or drag as a link. Left out for
   * pictures made on this device (a GIF cut in the GIF maker, an AI edit):
   * their source fields point at what they were made from, not at them.
   */
  link?: string;
  /** Made on this device: in the GIF maker ("cut") or by an AI action ("edit"). */
  made?: "cut" | "edit";
  /** A small still (data: URL). Left out when the picker said it already has it. */
  thumb?: string;
  /** Why it was suggested for this reply, when it was. */
  why?: string;
  /** When it was sent in this conversation, if within the last day. */
  sentHere?: string;
  /** The shelves that hold it (lib/picker/scopes.ts), by name. */
  shelves?: string[];
  /** Who added it there, by short name ("ana", "you"). */
  addedBy?: string;
  /**
   * Every version of this picture that the list holds (the picture as kept
   * and what was made from it), the original first, this one among them.
   * Set only on a tile that stands for several; the versions themselves
   * carry none. A picker flips through them in place.
   */
  versions?: PickerItem[];
  /** What this version is: "original", "words added", "AI edit"... Set on the versions of a tile. */
  version?: string;
  /** For the picture card: how big, when kept, how often used, and (while an AI is connected) who read it or why nobody did. */
  facts?: { bytes: number; width?: number; height?: number; durationMs?: number; keptAt: string; uses: number; lastUsedAt?: string; ai?: string };
}

/** A scope chip: everything, only the user's own library, or one shelf. */
export interface PickerScope {
  id: string;
  name: string;
}

export interface PickerSearchRequest {
  type: "gonnakeepthis/picker-search";
  text: string;
  limit: number;
  /** Content hashes whose thumbnails the picker already holds. */
  have: string[];
  /** A new value each time the picker opens; the worker re-reads the library then. */
  session: string;
  /**
   * The comment being replied to, when the site adapter can tell. With no
   * search text, the library is ordered by what fits it (on the device).
   */
  replyTo?: string;
  /** "all", "mine" or a shelf id. Left out: the last one used on this site. */
  scope?: string;
  /** The page's host, for remembering the scope per site. */
  host?: string;
  /** The page the picker is open on: what was kept from it comes first (library pageKey). */
  page?: string;
  /** The conversation (sent-here.ts conversationKey): what was sent in it lately steps aside. */
  chat?: string;
  /**
   * The in-page picker's order. Given: chosen now, and remembered for every
   * picker. Left out: the one last chosen anywhere, else "top".
   */
  order?: "top" | "newest" | "most-used" | "last-used";
  /** The in-page picker's next page: how many it already shows. */
  offset?: number;
  /**
   * Everything around one picture, closest first (packages/library around.ts):
   * look-alikes, its post, its place, shared tags, then the rest. With `only`,
   * just that group, the picture itself first. Typed words are ignored.
   */
  around?: { id: string; only?: PickerDoorId };
  /**
   * The popup and sidebar browse rather than pick for a reply: an order
   * (default for them "top"), filters, pages, and sections when nothing is
   * typed. Left out (the in-page picker): most used and recent, as before.
   */
  browse?: {
    /** Older popups' own order; now `order`, shared with every picker. */
    sort?: "top" | "newest" | "most-used" | "last-used";
    tag?: string;
    favourites?: boolean;
    /** Only GIFs and videos. */
    moving?: boolean;
    offset?: number;
    /** The library's most used tags, for the chip row. */
    wantTags?: boolean;
    /** How many the "Recent" row holds: one row of the grid. */
    recent?: number;
  };
}

/** A run of results under one heading, in order: `count` items from where the previous one ended. */
export interface FinderSection {
  /**
   * here: kept from the page the picker is on; recent: the last ones sent; go-to: the usual ones; new: just kept; rest: everything else.
   * Around a picture: like, page, place, tags (then rest), named by `title`.
   */
  id: "here" | "recent" | "go-to" | "new" | "rest" | PickerDoorId;
  count: number;
  /** The heading, when it depends on the picture (around): "From r/funny". */
  title?: string;
}

/** A group around a picture: look-alikes, its post, its place, shared tags. */
export type PickerDoorId = "like" | "page" | "place" | "tags";
export interface PickerDoor {
  id: PickerDoorId;
  title: string;
  count: number;
}

/** The doors around one picture, for the Peek: what is like it, from its post, its place, its tags. */
export interface PickerAroundRequest {
  type: "gonnakeepthis/picker-around";
  id: string;
  session: string;
  scope?: string;
}
export type PickerAroundResponse = { ok: true; doors: PickerDoor[] } | { ok: false; error: string };
export type PickerSearchResponse =
  | {
      ok: true;
      items: PickerItem[];
      total: number;
      /** Ordered for the reply, not by plain use. */
      suggested?: boolean;
      /** Typed: nothing matched every word as typed, so these only come close. */
      close?: boolean;
      /** Only with shelves: the chips to show, and the one searched. */
      scopes?: PickerScope[];
      scope?: string;
      /** Nothing typed, first page, "top" (the popup) or the in-page picker's own order: the sections, in order. */
      sections?: FinderSection[];
      /** Browsing with wantTags: the most used tags and how many hold each. */
      tags?: Array<[string, number]>;
      /** Browsing: the whole library (scope), before filters. */
      all?: number;
      /** The order these come in (asked for, or remembered for every picker). */
      order?: "top" | "newest" | "most-used" | "last-used";
    }
  | { ok: false; error: string };

/**
 * "png": a still for the clipboard (first frame of an animation). "original":
 * the file as saved. "preview": the original to play in a hovered or selected
 * tile, refused when it is too big to be worth sending, and never kept.
 * "video": a GIF as a short muted MP4, for a chat that would make it still.
 */
export interface PickerFileRequest {
  type: "gonnakeepthis/picker-file";
  id: string;
  as: "png" | "original" | "preview" | "video";
}
export type PickerFileResponse =
  | { ok: true; mimeType: string; data: string; name: string }
  | { ok: false; error: string };

/** Counts a use: a copy, a download or a copied link. Ranking leans on it. */
export interface PickerUsedRequest {
  type: "gonnakeepthis/picker-used";
  id: string;
  /** Where it was used and what it replied to, when the adapter knows. */
  site?: string;
  replyTo?: string;
  /** What was done, the search typed (kept on the item as usage.recent[].query, the person's own words for it), and where the pick stood. */
  action?: "inserted" | "copied" | "still" | "downloaded" | "link" | "dragged";
  text?: string;
  shownRank?: number;
  host?: string;
  /** The conversation, so the picker can step this one aside here for a day. */
  chat?: string;
  /** Sent from the toolbar popup or the sidebar (ui/Finder.tsx), not the in-page picker. */
  surface?: "popup" | "sidebar";
}
export type PickerUsedResponse = { ok: true } | { ok: false; error: string };

export type PickerRequest = PickerSearchRequest | PickerFileRequest | PickerUsedRequest | PickerAroundRequest;

/** Checked before the worker acts on a picker message from a page. */
export const PickerRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("gonnakeepthis/picker-search"),
    text: z.string().max(500),
    limit: z.number().int().min(1).max(200),
    have: z.array(z.string().max(64)).max(1000),
    session: z.string().max(100),
    replyTo: z.string().max(500).optional(),
    scope: z.string().max(64).optional(),
    host: z.string().max(80).optional(),
    chat: z.string().max(300).optional(),
    page: z.string().max(2000).optional(),
    order: z.enum(["top", "newest", "most-used", "last-used"]).optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
    around: z.object({ id: z.string().min(1).max(200), only: z.enum(["like", "page", "place", "tags"]).optional() }).optional(),
    browse: z
      .object({
        sort: z.enum(["top", "newest", "most-used", "last-used"]).optional(),
        tag: z.string().max(100).optional(),
        favourites: z.boolean().optional(),
        moving: z.boolean().optional(),
        offset: z.number().int().min(0).max(100_000).optional(),
        wantTags: z.boolean().optional(),
        recent: z.number().int().min(0).max(12).optional(),
      })
      .optional(),
  }),
  z.object({ type: z.literal("gonnakeepthis/picker-around"), id: z.string().min(1).max(200), session: z.string().max(100), scope: z.string().max(64).optional() }),
  z.object({ type: z.literal("gonnakeepthis/picker-file"), id: z.string().min(1).max(200), as: z.enum(["png", "original", "preview", "video"]) }),
  z.object({
    type: z.literal("gonnakeepthis/picker-used"),
    id: z.string().min(1).max(200),
    site: z.string().max(50).optional(),
    replyTo: z.string().max(500).optional(),
    action: z.enum(["inserted", "copied", "still", "downloaded", "link", "dragged"]).optional(),
    text: z.string().max(500).optional(),
    shownRank: z.number().int().min(0).max(1000).optional(),
    host: z.string().max(80).optional(),
    chat: z.string().max(300).optional(),
    surface: z.enum(["popup", "sidebar"]).optional(),
  }),
]);


/**
 * A picker's buttons that lead elsewhere, opened next to the page: a place to
 * keep from or the library's import (an empty picker), the Sites sheet (the
 * Firefox-on-a-Mac note, lib/picker/first-key.ts).
 */
export const PICKER_START_MESSAGE = "gonnakeepthis/picker-start";
export const PickerStartSchema = z.object({ type: z.literal(PICKER_START_MESSAGE), where: z.enum(["keep", "import", "sites"]) });

/** Firefox: copy an item's still from the worker (browser.clipboard.setImageData), not the page. */
export const PICKER_COPY_MESSAGE = "gonnakeepthis/picker-copy";
export const PickerCopySchema = z.object({ type: z.literal(PICKER_COPY_MESSAGE), id: z.string().min(1).max(200) });
