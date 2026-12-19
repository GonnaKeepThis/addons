import { isParked, isStoreBuild, parkedIn, type ParkedFeature } from "./parked";

/**
 * Sites beyond Reddit are opt-in modules. Each one asks for its own host
 * access when the user turns it on, so installing the extension grants
 * nothing on sites the user never uses, and a new site never widens the
 * permissions existing users already accepted (which would disable the
 * extension until they re-approve).
 *
 * A site is on when the user turned it on here AND the browser still grants
 * its origins (the user can revoke access from the browser's own UI). Its
 * content script is registered at runtime; the background worker re-syncs
 * the registrations on every start and whenever either input changes.
 */
export interface SiteModule {
  id: string;
  name: string;
  /** One line for the settings page. */
  blurb: string;
  /** Host access to request: the pages, plus the hosts the worker downloads from. */
  origins: string[];
  /** Pages the content script runs on. */
  matches: string[];
  /** The runtime-registered script WXT builds for it. */
  script: string;
  /**
   * "keep" (default): Keep buttons over pictures and the shortcuts. "picker":
   * a site where the user only replies; its script just hears the picker
   * shortcut in text boxes, which Firefox misses on a Mac (lib/shortcut-keys.ts).
   * The picker itself needs no site access (activeTab), so these are offered
   * in Firefox only.
   */
  kind?: "keep" | "picker";
  /** Set aside with this parked feature (lib/parked.ts): not offered, never registered. */
  parkedAs?: ParkedFeature;
  /** Still being tried in daily builds: store builds do not offer it yet. */
  trying?: boolean;
  /** A site people reply on: where its Keep buttons are not offered yet (store builds), it is still offered for the picker shortcut. */
  replies?: boolean;
}

const PICKER_BLURB = "The picker shortcut works in its text boxes from the first press, without a right-click first.";

/** A replying site whose Keep buttons are still being tried, as a store build offers it: the picker shortcut only. */
const asPickerSite = (s: SiteModule): SiteModule => ({ id: s.id, name: s.name, blurb: PICKER_BLURB, origins: [...s.matches], matches: [...s.matches], script: "/content-scripts/composer.js", kind: "picker" });

export const OPTIONAL_SITES: readonly SiteModule[] = [
  {
    id: "bluesky",
    name: "Bluesky",
    blurb: "Keep buttons on bsky.app images and GIFs. Thread context comes from Bluesky's public API, without your login.",
    origins: ["https://bsky.app/*", "https://*.bsky.app/*"],
    matches: ["https://bsky.app/*"],
    script: "/content-scripts/bluesky.js",
  },
  {
    id: "discord",
    name: "Discord",
    blurb: "Keep buttons on pictures, GIFs and videos in messages, with the conversation around them. The picker shortcut works in its text boxes from the first press.",
    // The pages, and the hosts its files and link previews are served from.
    origins: ["https://discord.com/*", "https://cdn.discordapp.com/*", "https://*.discordapp.net/*"],
    matches: ["https://discord.com/*"],
    script: "/content-scripts/sites.js",
  },
  {
    id: "x",
    name: "X",
    blurb: "Keep buttons on pictures and GIFs in posts, kept at full size. The picker shortcut works in its text boxes from the first press.",
    origins: ["https://x.com/*", "https://twitter.com/*", "https://pbs.twimg.com/*", "https://video.twimg.com/*"],
    matches: ["https://x.com/*", "https://twitter.com/*"],
    script: "/content-scripts/sites.js",
    trying: true,
    replies: true,
  },
  {
    id: "whatsapp",
    name: "WhatsApp Web",
    blurb: "Keep buttons on pictures, GIFs and videos in chats, once WhatsApp has loaded them. The picker shortcut works in its text boxes from the first press.",
    origins: ["https://web.whatsapp.com/*"],
    matches: ["https://web.whatsapp.com/*"],
    script: "/content-scripts/sites.js",
    trying: true,
    replies: true,
  },
  {
    id: "youtube",
    name: "YouTube",
    blurb: "Keep and GIF buttons on its players: keep the frame on screen, or cut a few seconds into a GIF. Never the whole video.",
    origins: ["https://www.youtube.com/*"],
    matches: ["https://www.youtube.com/*"],
    script: "/content-scripts/video.js",
    trying: true,
  },
  ...(
    [
      ["slack", "Slack", ["https://app.slack.com/*"]],
      ["telegram", "Telegram Web", ["https://web.telegram.org/*"]],
      ["github", "GitHub", ["https://github.com/*"]],
    ] as const
  ).map(
    ([id, name, origins]): SiteModule => ({
      id,
      name,
      blurb: PICKER_BLURB,
      origins: [...origins],
      matches: [...origins],
      script: "/content-scripts/composer.js",
      kind: "picker",
    }),
  ),
];

/**
 * The sites this build offers: OPTIONAL_SITES without the parked ones. The
 * manifest and settings sync still know every site, so a parked site's
 * stored choice and its optional access survive until it comes back.
 */
export const SHOWN_SITES: readonly SiteModule[] = offeredSites(isStoreBuild(), isParked);

/** The sites a build offers, for a store build or not, with a given parked list. */
export function offeredSites(store: boolean, parked: (f: ParkedFeature) => boolean): SiteModule[] {
  return OPTIONAL_SITES.filter((s) => !s.parkedAs || !parked(s.parkedAs)).flatMap((s) =>
    !(s.trying && store) ? [s] : s.replies ? [asPickerSite(s)] : [],
  );
}

/**
 * Sites where sending from the picker was checked by hand in a real browser,
 * the receiver's side included. Add one only when its row of the release
 * table (tools/live/send.ts) is green. Every reply box takes a picture
 * anyway; these are the ones the website and the store may name.
 */
export const SENDING_CHECKED: readonly string[] = ["Reddit", "Discord", "WhatsApp Web"];

/**
 * What the store edition offers, browser by browser: the one list the store
 * texts and the website are written from. `pnpm store:sites` writes it to
 * store/sites.json; a unit test fails when that file is behind, and
 * `pnpm store:verify` when a store text names a site this list does not.
 */
export function storeSites() {
  const parked = parkedIn("");
  const offered = offeredSites(true, (f) => parked.has(f));
  const keep = offered.filter((s) => (s.kind ?? "keep") === "keep").map((s) => s.name);
  // Picker-only sites need site access only in Firefox (on a Mac); Chrome's picker works by activeTab everywhere.
  const pickerFirefox = offered.filter((s) => s.kind === "picker").map((s) => s.name);
  return {
    /** Keep buttons from the install on. */
    always: ["Reddit"],
    /** Keep buttons once the person turns the site on, in both browsers. */
    keepOptIn: keep,
    /** Firefox only: the picker shortcut works in these sites' text boxes from the first press, once turned on. */
    pickerShortcutFirefox: pickerFirefox,
    /** Sending checked by hand (SENDING_CHECKED). */
    sendingChecked: [...SENDING_CHECKED],
    /** Every site a store text may name as one the add-on works on. */
    named: [...new Set(["Reddit", ...keep, ...pickerFirefox, ...SENDING_CHECKED])],
  };
}

