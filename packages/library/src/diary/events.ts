/**
 * The usage diary: a record, kept on this device only, of how the library is
 * used. It exists to answer product questions from real use instead of
 * guesses: what gets kept and from where, how things are found again, whether
 * reply suggestions beat the plain order, whether template matching matters,
 * and where the tool gets in the way.
 *
 * Rules every event follows:
 *  - Nothing here is ever sent anywhere. It is not synced and not part of the
 *    library export; the user exports it separately, by hand.
 *  - No text written by other people. Comments are reduced to derived values
 *    (whether there was one, which situation it read as, a word count).
 *  - The user's own search words only when they turned that on.
 *  - No item ids or addresses: the diary describes habits, not the library.
 */
import { z } from "zod";

/** Bumped when an event's shape changes, so an exported diary says how to read it. */
export const DIARY_VERSION = 2;

const Count = z.number().int().nonnegative();
const Short = z.string().max(80);
/**
 * A name a build's extras record an action or a place under, besides the
 * built-in ones: lower-case words and dashes, so it never carries text.
 * Entries the extras wrote earlier read back under the same rule.
 */
const ExtraName = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
/** Our own error texts, shortened, addresses removed (see cleanProblem). */
const ProblemText = z.string().max(160);

export const MediaKind = z.enum(["still", "gif", "video"]);
export type MediaKind = z.infer<typeof MediaKind>;

/** How a picture was kept. */
export const KeepVia = z.enum(["button", "keyboard", "menu", "link-menu", "import", "drop", "maker", "ai-edit"]);
export type KeepVia = z.infer<typeof KeepVia>;

export const PickAction = z.enum(["inserted", "copied", "still", "downloaded", "link", "dragged"]);
export type PickAction = z.infer<typeof PickAction>;

/** Which of the picked item's fields held the search words. */
export const MatchField = z.enum(["user-tag", "ai", "title", "context", "notes", "place"]);
export type MatchField = z.infer<typeof MatchField>;

const base = { at: z.iso.datetime() };

/** Something kept, or a try that failed. */
export const KeepEvent = z.object({
  ...base,
  kind: z.literal("keep"),
  via: KeepVia,
  site: Short,
  /** A post, a comment (it had a parent), or a picture on some page. */
  from: z.enum(["post", "comment", "page"]),
  /** The subreddit or community, as the site names it. */
  community: Short.optional(),
  media: MediaKind.optional(),
  result: z.enum(["saved", "duplicate", "failed"]),
  /** A duplicate whose thread was new to the item. */
  newContext: z.boolean().optional(),
  stored: z.enum(["file", "link"]).optional(),
  /** What context came with it, as yes/no and counts. */
  context: z.object({ title: z.boolean(), caption: z.boolean(), parent: z.boolean(), replies: Count }).optional(),
  problem: ProblemText.optional(),
});

/** The picker was asked for. */
export const PickerOpenEvent = z.object({
  ...base,
  kind: z.literal("picker-open"),
  /** The browser shortcut, the shortcut caught by the page (Firefox text boxes), or the right-click menu. */
  via: z.enum(["shortcut", "page-key", "menu"]),
  /** The page's host, without www. */
  host: Short.optional(),
  /** Where it could not run and the library opened instead. */
  fallback: z.boolean().optional(),
});

/** One picker session, from opening to closing. Sent by the picker itself. */
export const PickerEvent = z.object({
  ...base,
  kind: z.literal("picker"),
  host: Short.optional(),
  /** A reply box the site adapter knows, a plain text box, or none found. */
  composer: z.enum(["site", "generic", "none"]),
  insertable: z.boolean(),
  /** Whether the adapter could tell which comment was being answered. */
  replyTo: z.boolean(),
  /** Whether the first screen was ordered for the reply. */
  suggested: z.boolean(),
  /** Library size the picker saw. */
  total: Count,
  /** How many searches ran (typing included) and whether anything was typed. */
  searches: Count,
  typed: z.boolean(),
  /** Words in the last search. */
  words: Count,
  ms: Count,
  outcome: z.enum(["inserted", "copied", "still", "downloaded", "link", "dragged", "escaped", "clicked-away", "toggled", "error"]),
  /** 1-based position of the pick in what was shown. */
  rank: Count.optional(),
  /** The reply box refused the file and it was copied instead. */
  insertFailed: z.boolean().optional(),
});

/** Something from the library was used: in the picker or on the library page. */
export const PickEvent = z.object({
  ...base,
  kind: z.literal("pick"),
  /** The in-page picker, the toolbar popup, the sidebar, the library grid or an item's page. */
  from: z.enum(["picker", "popup", "sidebar", "library", "detail"]),
  action: PickAction,
  host: Short.optional(),
  typed: z.boolean(),
  words: Count,
  matched: z.array(MatchField),
  /** The user's own search words, only when they allowed it. */
  text: z.string().max(200).optional(),
  /** While replying: the pick's rank in the suggested and the plain order. */
  suggestedRank: Count.optional(),
  plainRank: Count.optional(),
  shownRank: Count.optional(),
  /** The situation the comment read as (packages/library/src/suggest/situations.ts). */
  situation: Short.optional(),
  item: z.object({
    ageDays: Count,
    /** Uses before this one. */
    uses: Count,
    media: MediaKind,
    site: Short,
    tagged: z.boolean(),
    ai: z.boolean(),
    favourite: z.boolean(),
    /** Distance in bits to the nearest seed template, when hashed. */
    template: Count.optional(),
  }),
});

/** The library page: finding, editing and tidying. */
export const LibraryEvent = z.object({
  ...base,
  kind: z.literal("library"),
  action: z.union([
    z.enum([
      "open",
      "search",
      "filter-tag",
      "filter-favourites",
      "filter-format",
      "filter-site",
      "filter-page",
      "sort",
      "open-item",
      "tag",
      "untag",
      "favourite",
      "unfavourite",
      "notes",
      "delete",
      "undo",
      "import",
      "export",
      "backup-nudge",
      "ai-tag",
    ]),
    ExtraName,
  ]),
  words: Count.optional(),
  results: Count.optional(),
  /** Search words, only when allowed. */
  text: z.string().max(200).optional(),
  /** open-item: position in the grid, and whether a search or filter was on. */
  rank: Count.optional(),
  filtered: z.boolean().optional(),
  count: Count.optional(),
  /** tag: where the tag came from. */
  source: z.enum(["typed", "suggested", "bulk"]).optional(),
  value: Short.optional(),
});

/** Something failed or got in the way. */
export const ProblemEvent = z.object({
  ...base,
  kind: z.literal("problem"),
  where: z.union([z.enum(["keep", "picker", "library", "sync", "ai", "import", "shortcut"]), ExtraName]),
  what: ProblemText,
  host: Short.optional(),
});

/** A switch was flipped. */
export const SwitchEvent = z.object({
  ...base,
  kind: z.literal("switch"),
  what: z.enum(["keep-buttons", "suggestions", "diary", "search-words", "sync", "folder-copy"]),
  on: z.boolean(),
  /** sync: where to (the sync target's id: r2, b2, ...). */
  value: Short.optional(),
  scope: z.enum(["all", "site"]).optional(),
  site: Short.optional(),
  via: z.enum(["shortcut", "menu", "settings", "button"]).optional(),
});

/** Installs, updates and browser starts, with the library size then: losses show up here. */
export const LifecycleEvent = z.object({
  ...base,
  kind: z.literal("lifecycle"),
  what: z.enum(["install", "update", "browser-update", "startup"]),
  version: Short,
  installType: Short.optional(),
  browser: Short.optional(),
  items: Count.optional(),
});

/**
 * The toolbar popup or the sidebar: one event when it opens and one when it
 * closes, with what happened in between. Picks in it are "pick" events.
 */
export const FinderEvent = z.object({
  ...base,
  kind: z.literal("finder"),
  surface: z.enum(["popup", "sidebar"]),
  phase: z.enum(["open", "close"]),
  /** The host of the tab it was opened over, without www. */
  host: Short.optional(),
  /** close: how long it was open, the searches run, whether anything was typed, words in the last search, and picks. */
  ms: Count.optional(),
  searches: Count.optional(),
  typed: z.boolean().optional(),
  words: Count.optional(),
  picks: Count.optional(),
});

/** Pictures that came from another device by sync: counts only. Keeps made here are "keep" events. */
export const ArrivedEvent = z.object({
  ...base,
  kind: z.literal("arrived"),
  by: z.enum(["sync"]),
  count: Count,
  /** Removed here because another device removed them. */
  removed: Count.optional(),
});

/** Editor features a made picture used, as names only. */
export const EditorFeature = z.enum([
  "trim",
  "captions",
  "stickers",
  "crop",
  "moving-crop",
  "erase",
  "hide",
  "speed",
  "reverse",
  "boomerang",
  "once",
]);
export type EditorFeature = z.infer<typeof EditorFeature>;

/** The GIF maker and picture editor, and the AI actions run in it. */
export const EditorEvent = z.object({
  ...base,
  kind: z.literal("editor"),
  /** open: the editor opened on something; made: something was made and kept; ai: an AI action ran. */
  action: z.enum(["open", "made", "ai"]),
  /** open: a library item, a made one opened again, a web address, or a file from disk. */
  from: z.enum(["item", "again", "web", "file"]).optional(),
  media: MediaKind.optional(),
  /** made: what came out, and which features it used. */
  format: z.enum(["gif", "video", "image"]).optional(),
  features: z.array(EditorFeature).optional(),
  /** ai: which action ("erase-text", "ask", "fix-area", "translate") and who answered. */
  tool: Short.optional(),
  provider: Short.optional(),
  result: z.enum(["saved", "duplicate", "done", "failed"]).optional(),
  /** ai: what the provider charged, when known. */
  costUsd: z.number().nonnegative().optional(),
  ms: Count.optional(),
  problem: ProblemText.optional(),
});

/** Once a day: the library's shape. */
export const SnapshotEvent = z.object({
  ...base,
  kind: z.literal("snapshot"),
  items: Count,
  stills: Count,
  gifs: Count,
  videos: Count,
  tagged: Count,
  ai: Count,
  favourites: Count,
  used: Count,
  linkOnly: Count,
  /** Kept from a comment (had a parent). */
  fromComments: Count,
  sites: z.record(z.string(), Count),
  /** Items hashed, and how many sit within 10 and 13 bits of a seed template. */
  hashed: Count,
  templateNear: Count,
  templateClose: Count,
});

export const DiaryEvent = z.discriminatedUnion("kind", [
  KeepEvent,
  PickerOpenEvent,
  PickerEvent,
  PickEvent,
  LibraryEvent,
  ProblemEvent,
  SwitchEvent,
  LifecycleEvent,
  SnapshotEvent,
  FinderEvent,
  ArrivedEvent,
  EditorEvent,
]);
export type DiaryEvent = z.infer<typeof DiaryEvent>;
export type DiaryKind = DiaryEvent["kind"];
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An event as written by its source; the time is added when it is recorded. */
export type DiaryEntry = DistributiveOmit<DiaryEvent, "at"> & { at?: string };

/** What a web page's content script may write: its own picker sessions and problems. */
export const ContentDiaryEvent = z.discriminatedUnion("kind", [PickerEvent, ProblemEvent]);

/** Our own error texts can carry an address or a file name; the diary keeps neither. */
export function cleanProblem(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<address>")
    .replace(/\b[\w.-]+\.(png|jpe?g|gif|webp|mp4|webm|avif)\b/gi, "<file>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/** "www.reddit.com" -> "reddit.com". */
export function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    // An extension's own page: its host is the install's random id, which says nothing and names the install.
    if (/-extension:$/.test(parsed.protocol)) return "extension";
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    const host = parsed.hostname.replace(/^www\./, "");
    return host.slice(0, 80) || undefined;
  } catch {
    return undefined;
  }
}

export function mediaKind(media: { mimeType: string; animated: boolean }): MediaKind {
  if (media.mimeType.startsWith("video/")) return "video";
  return media.animated ? "gif" : "still";
}

export const wordCount = (text: string | undefined) => (text ?? "").trim().split(/\s+/).filter(Boolean).length;

/** Install, update and start events closer together than this, and otherwise the same, are one. */
export const LIFECYCLE_REPEAT_MS = 10 * 60_000;

/**
 * Whether a lifecycle event only repeats the last one: a developer build
 * reloaded several times in a row reports "update" each time, with the same
 * version and library size, and says nothing new.
 */
export function repeatsLifecycle(
  last: { at: string; kind: string; what?: unknown; version?: unknown; installType?: unknown; browser?: unknown; items?: unknown } | undefined,
  next: { what: string; version: string; installType?: string; browser?: string; items?: number },
  now: Date,
): boolean {
  if (!last || last.kind !== "lifecycle") return false;
  const age = now.getTime() - Date.parse(last.at);
  if (!(age >= 0 && age < LIFECYCLE_REPEAT_MS)) return false;
  return last.what === next.what && last.version === next.version && last.installType === next.installType && last.browser === next.browser && last.items === next.items;
}

/** The editor features a recipe used, by name. `durationMs`: the source's length, to tell a trim. */
export function editorFeatures(
  recipe: {
    startMs: number;
    endMs: number;
    speed: number;
    direction: string;
    plays: number;
    crop?: unknown;
    cropKeys?: readonly unknown[] | undefined;
    captions: ReadonlyArray<{ text: string }>;
    stickers: readonly unknown[];
    erase?: readonly unknown[] | undefined;
    areas?: readonly unknown[] | undefined;
    format?: string;
  },
  durationMs: number,
): EditorFeature[] {
  const out: EditorFeature[] = [];
  const still = recipe.format === "image";
  if (!still && durationMs > 0 && (recipe.startMs > 50 || recipe.endMs < durationMs - 50)) out.push("trim");
  if (recipe.captions.some((c) => c.text.trim())) out.push("captions");
  if (recipe.stickers.length) out.push("stickers");
  if ((recipe.cropKeys?.length ?? 0) >= 2) out.push("moving-crop");
  else if (recipe.crop || recipe.cropKeys?.length) out.push("crop");
  if (recipe.erase?.length) out.push("erase");
  if (recipe.areas?.length) out.push("hide");
  if (!still) {
    if (Math.abs(recipe.speed - 1) > 0.01) out.push("speed");
    if (recipe.direction === "reverse") out.push("reverse");
    if (recipe.direction === "boomerang") out.push("boomerang");
    if (recipe.plays > 0) out.push("once");
  }
  return out;
}
