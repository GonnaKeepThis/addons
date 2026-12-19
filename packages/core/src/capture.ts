import { z } from "zod";

/** Bumped whenever the stored shape changes; migrations key off it. */
export const CAPTURE_SCHEMA_VERSION = 18;

export const MediaInfo = z.object({
  mimeType: z.string(),
  byteSize: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationMs: z.number().nonnegative().optional(),
  animated: z.boolean(),
  /**
   * Whether this browser keeps the file. "file": the full file is stored.
   * "link": only the record and a thumbnail; the original is fetched from
   * `source.originalMediaUrl` when it is used (see loadMedia). Added in schema 4.
   */
  stored: z.enum(["file", "link"]).default("file"),
  /** When the original was last found missing or changed at its source. Added in schema 4. */
  sourceGoneAt: z.iso.datetime().optional(),
  /**
   * When a better original replaced the file first kept (a full GIF for a
   * site's smaller or recompressed copy). The capture keeps its id; the
   * contentHash is then the new file's. Added in schema 5.
   */
  originalFoundAt: z.iso.datetime().optional(),
});
export type MediaInfo = z.infer<typeof MediaInfo>;

/** Where the media was found. Filled by a site adapter. */
export const CaptureSource = z.object({
  site: z.string(),
  permalink: z.url(),
  originalMediaUrl: z.url(),
  author: z.string().optional(),
  community: z.string().optional(),
  nsfw: z.boolean().default(false),
  /**
   * The site says only invited people can see this place (a private Reddit
   * community). Such a keep is never read by an AI on its own. Added in schema 17.
   */
  closed: z.boolean().optional(),
});
export type CaptureSource = z.infer<typeof CaptureSource>;

/**
 * The conversation around the media, stored as text because threads get
 * deleted. This is the main signal for what a reaction is used for.
 */
export const CaptureContext = z.object({
  postTitle: z.string().optional(),
  /** Text posted together with the media: the comment's own words, or a post's body. Added in schema 3. */
  caption: z.string().optional(),
  /** What the site says the media is: alt text, or the title of a GIF from a GIF picker. Added in schema 3. */
  mediaText: z.string().optional(),
  parentText: z.string().optional(),
  /**
   * Further up the thread than parentText, nearest first: the comments the
   * answered one was itself answering. A short "lol" above a reaction says
   * little; the line it laughed at says what the reaction is for. Added in schema 15.
   */
  above: z.array(z.string()).optional(),
  /** The post's own text when the media sits in a comment (a post's media keeps its text in caption). Added in schema 15. */
  postText: z.string().optional(),
  /** The label the community put on the post (Reddit flair): often the show, game or topic. Added in schema 15. */
  flair: z.string().optional(),
  replies: z.array(z.string()).default([]),
  score: z.number().int().optional(),
});
export type CaptureContext = z.infer<typeof CaptureContext>;

/** Everything the user typed. Never written by AI. */
export const UserFields = z.object({
  tags: z.array(z.string()).default([]),
  favourite: z.boolean().default(false),
  notes: z.string().optional(),
  /**
   * The person's "not for AI": no AI outside this device is ever sent this
   * keep, wherever it came from and whatever asks. Present only when set.
   * Added in schema 17.
   */
  notForAi: z.boolean().optional(),
});
export type UserFields = z.infer<typeof UserFields>;

/** Everything a model produced. Safe to discard and regenerate. */
export const AiFields = z.object({
  intents: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  description: z.string().optional(),
  imageText: z.string().optional(),
  meme: z
    .object({
      name: z.string(),
      confidence: z.number().min(0).max(1),
      referenceUrl: z.url().optional(),
    })
    .optional(),
  provider: z.string(),
  model: z.string(),
  promptVersion: z.string(),
  enrichedAt: z.iso.datetime(),
});
export type AiFields = z.infer<typeof AiFields>;

/** Most recent uses kept per item, and most recent extra sightings. */
export const RECENT_LIMIT = 20;

/**
 * One use of an item (copied, inserted, downloaded) and, when the site
 * adapter can tell, what it was a reply to. Over time this is the user's own
 * record of when they reach for a reaction, which no model can infer.
 */
export const UseEvent = z.object({
  at: z.iso.datetime(),
  site: z.string().optional(),
  /** The text being replied to, trimmed. */
  replyTo: z.string().max(500).optional(),
  /**
   * What the person typed to find it before this pick: their own words for
   * it, which search then weighs like their tags. Never shown. Added in schema 16.
   */
  query: z.string().max(100).optional(),
});
export type UseEvent = z.infer<typeof UseEvent>;

export const Usage = z.object({
  count: z.number().int().nonnegative().default(0),
  lastUsedAt: z.iso.datetime().optional(),
  /** Newest last, at most RECENT_LIMIT. */
  recent: z.array(UseEvent).default([]),
});
export type Usage = z.infer<typeof Usage>;

/**
 * Another place the same file was kept from. The first one is the capture's
 * own source and context; reposts add sightings, so a reaction gathers the
 * contexts it was used in instead of keeping only the first.
 */
export const Sighting = z.object({
  source: CaptureSource,
  context: CaptureContext,
  seenAt: z.iso.datetime(),
});
export type Sighting = z.infer<typeof Sighting>;


/**
 * How a GIF made in the GIF maker was cut from its source, so it can be
 * opened again with the same settings. Times are in the source's own
 * timeline. Added in schema 6.
 */
export const MadeCaption = z.object({
  text: z.string().max(500),
  /** Shown from/until this time; both absent: the whole clip. */
  startMs: z.number().nonnegative().optional(),
  endMs: z.number().nonnegative().optional(),
  position: z.enum(["top", "middle", "bottom"]),
  /** Where the text's middle sits, as a share of the height, when dragged off the three spots. */
  y: z.number().min(0).max(1).optional(),
  /** Where the text's middle sits, as a share of the width; absent: centred. Added in schema 10 (text lifted off the picture stays where it was). */
  x: z.number().min(0).max(1).optional(),
  /** Text height as a share of the picture's height. */
  size: z.number().min(0.02).max(0.5),
  style: z.enum(["meme", "label", "plain"]),
  /** The letters' colour (#rrggbb); absent: the style's own. Added in schema 10 (dark text lifted off a picture stays dark). */
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
});
export type MadeCaption = z.infer<typeof MadeCaption>;

/**
 * A part of the picture hidden on purpose: blurred or pixelated, like a
 * face, a name or a number. Shares of the output frame, like stickers.
 * Added in schema 11.
 */
export const MadeArea = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().gt(0).max(1),
  h: z.number().gt(0).max(1),
  effect: z.enum(["blur", "pixelate"]),
  startMs: z.number().nonnegative().optional(),
  endMs: z.number().nonnegative().optional(),
});
export type MadeArea = z.infer<typeof MadeArea>;

/** An emoji stuck on the picture. */
export const MadeSticker = z.object({
  emoji: z.string().min(1).max(16),
  /** Centre, as shares of the width and height. */
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** Height as a share of the picture's height. */
  size: z.number().min(0.03).max(1),
  startMs: z.number().nonnegative().optional(),
  endMs: z.number().nonnegative().optional(),
});
export type MadeSticker = z.infer<typeof MadeSticker>;

/**
 * The crop at one moment of a crop that moves: shares of the source, the
 * same proportions as `crop`. `ease`: "glide" eases in from the previous
 * point, "cut" jumps to it. `tracked`: made by "follow this", replaced when
 * the track runs again. Added in schema 7.
 */
export const CropKey = z.object({
  atMs: z.number().nonnegative(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().gt(0).max(1),
  h: z.number().gt(0).max(1),
  ease: z.enum(["glide", "cut"]).optional(),
  tracked: z.boolean().optional(),
});
export type CropKey = z.infer<typeof CropKey>;

export const EraseArea = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().gt(0).max(1),
  h: z.number().gt(0).max(1),
  ink: z.enum(["light", "dark"]),
});
export type EraseArea = z.infer<typeof EraseArea>;

export const MadeRecipe = z.object({
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  /** Frames per second in the GIF. */
  fps: z.number().min(1).max(50),
  /** Output width in pixels; the height follows the crop. */
  width: z.number().int().positive(),
  speed: z.number().min(0.1).max(8),
  direction: z.enum(["forward", "reverse", "boomerang"]),
  /** 0: loops forever, 1: plays once, n: plays n times. */
  plays: z.number().int().nonnegative(),
  colors: z.number().int().min(2).max(256),
  dither: z.boolean(),
  /** Part of the source kept, as shares of its width and height. Absent: all of it. */
  crop: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) })
    .optional(),
  /** A crop that moves: points in source time, sorted. Two or more make it move. Added in schema 7. */
  cropKeys: z.array(CropKey).max(2000).optional(),
  captions: z.array(MadeCaption).max(20).default([]),
  /**
   * Text taken off the picture, so it can be written again as a caption:
   * areas as shares of the source, where lettering of that ink (light or
   * dark) is filled from what surrounds it. Added in schema 10.
   */
  erase: z.array(EraseArea).max(40).optional(),
  stickers: z.array(MadeSticker).max(30).default([]),
  /** Blurred or pixelated parts, drawn under stickers and text. Added in schema 11. */
  areas: z.array(MadeArea).max(20).optional(),
  /** "gif"; "video": a muted MP4 (WebM where the browser cannot make MP4), far smaller; "image": a still, PNG or JPEG like its source (schema 9). */
  format: z.enum(["gif", "video", "image"]).default("gif"),
});
export type MadeRecipe = z.infer<typeof MadeRecipe>;

export const Made = z.object({
  /** The library item it was made from, when it was one. */
  fromId: z.string().optional(),
  recipe: MadeRecipe,
  madeAt: z.iso.datetime(),
});
export type Made = z.infer<typeof Made>;

/**
 * How a picture made by an AI image action came about: which pictures went
 * in, what was asked, and of whom. Kept so the action can be run again or
 * tuned, and so the library can show the result next to its sources.
 * Added in schema 8.
 */
export const Edited = z.object({
  /** Library items used as inputs, in the order they were sent (picture 1, 2...). */
  fromIds: z.array(z.string()).max(16).default([]),
  /** The names the user gave those pictures for the prompt ("boss"), same order; "" for none. */
  names: z.array(z.string().max(24)).max(16).default([]),
  /** "each": one result per picture; "together": one result from all of them. */
  mode: z.enum(["each", "together"]).default("each"),
  /** Areas the prompt referred to: which input, its letter, and where (shares of width/height). */
  marks: z
    .array(z.object({ input: z.number().int().nonnegative(), letter: z.string().regex(/^[A-Z]$/), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) }))
    .max(26)
    .default([]),
  /** Built-in action id ("change-caption", ...) or "custom:<id>" for a saved one. */
  action: z.string().min(1).max(80),
  /** The words the user typed into the action (new caption, free prompt...). */
  fields: z.record(z.string(), z.string().max(2000)).default({}),
  /** The prompt as the user wrote it, references and all (@1, {{caption}}), for running again. */
  template: z.string().max(8000).optional(),
  /** The prompt that was actually sent, after the model's template. */
  prompt: z.string().max(8000),
  /** "gemini", "openrouter", "fal" or "openai". */
  provider: z.string().min(1).max(40),
  model: z.string().min(1).max(200),
  /** Model parameters sent besides the prompt (aspect ratio, seed...). */
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  /** What the provider charged or, when it does not say, the list price. */
  costUsd: z.number().nonnegative().optional(),
  editedAt: z.iso.datetime(),
});
export type Edited = z.infer<typeof Edited>;

/**
 * The words written on the picture, read on this device (no AI, no key). A
 * search word source only: never shown. `reader` names the reader and its
 * version, so a better one reads everything again. Empty text: read, and
 * nothing found. Added in schema 14.
 */
export const PictureText = z.object({
  text: z.string().max(2000),
  reader: z.string().min(1),
});
export type PictureText = z.infer<typeof PictureText>;

/**
 * When each mergeable field was last edited (hybrid logical clock stamps,
 * see clock.ts), so sync can merge two browsers' edits field by field.
 * Absent entries fall back to `updatedAt`. Added in schema 12.
 *
 * `tags` (schema 13) is when the person's own tags last changed. Tags still
 * merge as a set; the time only tells a person's edit from a use when a
 * delete from elsewhere meets a device with nothing to compare against.
 */
const Stamp = z.iso.datetime();
export const FieldClock = z.object({
  favourite: Stamp.optional(),
  notes: Stamp.optional(),
  notForAi: Stamp.optional(),
  ai: Stamp.optional(),
  made: Stamp.optional(),
  edited: Stamp.optional(),
  file: Stamp.optional(),
  source: Stamp.optional(),
  context: Stamp.optional(),
  perceptualHash: Stamp.optional(),
  pictureText: Stamp.optional(),
  tags: Stamp.optional(),
});
export type FieldClock = z.infer<typeof FieldClock>;

/**
 * Who put a picture into a shared shelf, and when: an opaque id of the
 * adder, which whoever keeps the shelf can name, and the time. Only a
 * shelf's copy carries it; the personal library never does. The first add
 * wins: nothing changes it afterwards. Added in schema 18.
 */
export const ShelfAdded = z.object({
  by: z.string().min(1).max(100),
  at: z.iso.datetime(),
});
export type ShelfAdded = z.infer<typeof ShelfAdded>;

export const Capture = z.object({
  schemaVersion: z.literal(CAPTURE_SCHEMA_VERSION),
  id: z.string().min(1),
  /** SHA-256 of the file bytes, hex. Also the file's storage key. */
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** Perceptual hash, for near-duplicate detection. Added in a later milestone. */
  perceptualHash: z.string().optional(),
  /** Words read off the picture on the device. Added in schema 14. */
  pictureText: PictureText.optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  media: MediaInfo,
  source: CaptureSource,
  context: CaptureContext,
  /** Newest last, at most RECENT_LIMIT. Added in schema 2. */
  sightings: z.array(Sighting).default([]),
  user: UserFields,
  ai: AiFields.optional(),
  usage: Usage,
  /** Set on GIFs made in the GIF maker. Added in schema 6. */
  made: Made.optional(),
  /** Set on pictures made by an AI image action. Added in schema 8. */
  edited: Edited.optional(),
  /** Per-field edit times for sync merges. Added in schema 12. */
  clock: FieldClock.optional(),
  /** On a shared shelf: who added it there, and when. Added in schema 18. */
  added: ShelfAdded.optional(),
});
export type Capture = z.infer<typeof Capture>;

/** What an adapter hands to the core: the bytes plus what it knows about them. */
export interface CaptureDraft {
  file: Blob;
  source: CaptureSource;
  context: CaptureContext;
  /** GIF maker output: how it was made. */
  made?: Made;
  /** AI image action output: how it was made. */
  edited?: Edited;
}
