/**
 * The product's words. One word per thing, on every surface: popup, sidebar,
 * library, detail, picker, Make, Settings, Setup, sync, toasts and errors.
 * `copy.test.ts` scans the interface's source and fails when one of the
 * BANNED synonyms comes back. A build's extras add their own terms
 * (lib/extras/types.ts Extras.terms) and check their own words the same way.
 *
 * Controls keep these plain names in every theme. Character lives only in a
 * short list of moments (see MOMENTS), which may get a night variant later.
 */

/** The glossary: the word to use, and what it names. */
export const TERMS = {
  library: "Library",
  keep: "Keep",
  /** The feature: how a keep is stored. */
  keeping: "Keeping",
  kept: "Kept",
  unkeep: "Unkeep",
  send: "Send",
  copy: "Copy",
  download: "Download",
  open: "Open",
  picker: "Picker",
  sync: "Sync",
  devices: "Devices",
  ai: "AI",
  folder: "Folder",
  /** Sites beyond Reddit, each turned on here. */
  sites: "Sites",
  /** What this device records about its own use; never leaves it. */
  diary: "Usage diary",
  /** The feature (settings, Control Center). The thing on a page stays "Keep button". */
  buttons: "Buttons",
  make: "Make",
  /** The setting: Day, Night or System. */
  look: "Look",
  /** On a shelf others add to: who put a picture there ("Added by ana"). Never "shared by", "posted by" or "uploaded by". */
  addedBy: "Added by",
  /** The page that lists every power, on or off, one sheet each (it replaced the Settings page). */
  controlCenter: "Control Center",
  /** Inside the Control Center: Check everything and Report a problem (it was "Lab"). */
  help: "Help",
} as const;

export interface Banned {
  /** Matched against each user-facing string. */
  pattern: RegExp;
  /** What to write instead. */
  use: string;
  /** Only these paths may still say it (relative to apps/extension, prefix match). */
  allowIn?: string[];
}

/**
 * Synonyms that drifted in over ten days of features. Each one names a thing
 * the glossary already has a word for.
 */
export const BANNED: Banned[] = [
  { pattern: /\bstash(es)?\b/i, use: "library" },
  // The row that checks and reports was "Lab" until 2026-12-07: a stranger with a problem looks for Help.
  { pattern: /\bLab\b/, use: "Help" },
  { pattern: /\bcollections?\b/i, use: "library" },
  // "Save" meant keep in one place, download in another and "store a setting" in a third.
  { pattern: /\b(un)?sav(e|es|ed|ing)\b/i, use: "keep (a picture), download (a file), or a word for what the button does" },
  { pattern: /\b(quick|reaction) picker\b/i, use: "picker" },
  // The app on the Mac is Finder; our own picker was once called a finder.
  { pattern: /\bfinder\b/, use: "picker" },
  { pattern: /\bkeep a copy (everywhere|safe)\b/i, use: "sync" },
  { pattern: /\bthis browser\b/i, use: "this device" },
  // Who put a picture on a shelf: "added by", one phrase everywhere.
  { pattern: /\b(shared|posted|uploaded|contributed) by\b/i, use: "added by" },
  { pattern: /\b(link|add) (another|a second|a new) browser\b/i, use: "link another device" },
  { pattern: /\bAI tagging\b/i, use: "AI" },
  { pattern: /\byour AI\b/i, use: "AI" },
  { pattern: /\bconnect an AI\b/i, use: "connect AI" },
  { pattern: /\bfolder copy\b/i, use: "Folder" },
  { pattern: /\byour folder\b/i, use: "the folder" },
  { pattern: /\bmake a GIF\b/i, use: "Make" },
  { pattern: /\bGIF maker\b/i, use: "Make" },
  { pattern: /\beditor\b/i, use: "Make" },
  // Enter sends: it inserts where it can and copies where it can't. One verb for both.
  { pattern: /\binsert(s|ed|ing)?\b/i, use: "send" },
  // The Settings landing is called Overview; "Setup" is never shown.
  { pattern: /\bSetup\b/, use: "Overview (Settings) or First steps (the checklist)" },
  // The look changes colours (Day, Night): words never name one ("the pink Keep button" is ink by day).
  { pattern: /\b(pink|lime|yellow|green|blue|red|purple|orange|grey|gray)\b/i, use: "what the thing is or does, not its colour" },
  // Settings became the Control Center: an instruction names the place that exists.
  { pattern: /\b(in|[Oo]pen) Settings\b|\bSettings, [A-Z]/, use: "the Control Center (and the row: \"the Control Center, Sync\")", allowIn: ["../../store/listing.md"] },
  // Storage is a sync setting; everywhere else it is just Sync.
  {
    pattern: /\bbuckets?\b/i,
    use: "sync (outside the storage settings)",
    allowIn: [
      "entrypoints/options/",
      "entrypoints/welcome/",
      "../../store/listing.md",
      "lib/sync-",
      "lib/remote-settings.ts",
      "lib/credentials.ts",
      "lib/device-link.ts",
      "lib/devices.ts",
      "lib/held-deletes.ts",
      "lib/problem.ts",
      "lib/permissions.ts",
    ],
  },
];

/**
 * The public edition's voice: a free tool with no company behind its words,
 * so it never says "we" (it says what the add-on does). Apart from BANNED,
 * which a build's extras also run over their own words: a service that holds
 * an account may speak as itself.
 */
export const PUBLIC_VOICE: Banned[] = [
  { pattern: /\b(we|we're|we've|we'll|we'd|our|ours|us)\b/i, use: "what the add-on does, or the passive", allowIn: ["../../store/"] },
];

/**
 * What Enter does in a picker, said the same way everywhere (welcome, the
 * Control Center, the store listing): the picture goes into the reply box,
 * and only where a box will not take it is it copied for a paste.
 */
export const ENTER_SENDS = "It goes straight into the reply box. Where a box won't take it, it's copied, ready to paste.";

/**
 * The moments that may speak in the theme's voice. Everything else is a plain,
 * functional word in every theme. Night (Xerox) is lowercase and dry. Deleting
 * every `night` line must leave a working product: each falls back to `day`.
 */
export type Theme = "day" | "night";
export interface Moment {
  day: string;
  night?: string;
}

export const MOMENTS = {
  /** The Keep button and toast right after a keep. */
  kept: { day: "Kept!" },
  /** The toast after an unkeep, with Undo. */
  unkept: { day: "Unkept." },
  /** The library with nothing in it. */
  libraryEmpty: { day: "Your library is empty. For now." },
  /** The opening words of an error the picker could not get past. */
  couldNot: { day: "Could not do that" },
  /** The status pill when nothing needs the person. */
  allInOrder: { day: "All in order" },
} satisfies Record<string, Moment>;

export type MomentId = keyof typeof MOMENTS;

/** The theme moments speak in; ui/look/look.ts keeps it in step with what shows. */
let shown: Theme = "day";
export function setMomentTheme(theme: Theme): void {
  shown = theme;
}

/** A moment's line for this theme (the one showing, unless given), falling back to the day line. */
export function moment(id: MomentId, theme: Theme = shown): string {
  const m: Moment = MOMENTS[id];
  return (theme === "night" && m.night) || m.day;
}
