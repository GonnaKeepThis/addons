import { z } from "zod";

/** GIF maker page to worker: a made GIF was kept; run thumbnails, folder copy and AI tagging for it. */
export const MADE_SAVED_MESSAGE = "gonnakeepthis/made-saved";

export const MadeSavedSchema = z.object({
  type: z.literal(MADE_SAVED_MESSAGE),
  id: z.string().min(1).max(200),
});
export type MadeSavedRequest = z.infer<typeof MadeSavedSchema>;

/** Reddit's GIF sticker to worker: open the maker on a post's video. */
export const OpenMakerSchema = z.object({
  type: z.literal("gonnakeepthis/open-maker"),
  url: z.string().url().max(2048).refine((u) => /^https:\/\/(?:[a-z]+\.)?(?:reddit\.com|redd\.it)\//.test(u), "only Reddit addresses"),
  atMs: z.number().int().nonnegative().max(24 * 3600 * 1000).optional(),
});

/** A page's "Kept!" sticker to worker: open the library on that item, next to the page. */
export const OPEN_ITEM_MESSAGE = "gonnakeepthis/open-item";
export const OpenItemSchema = z.object({
  type: z.literal(OPEN_ITEM_MESSAGE),
  id: z.string().min(1).max(200),
});
export type OpenItemRequest = z.infer<typeof OpenItemSchema>;
