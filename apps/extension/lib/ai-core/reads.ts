import type { Capture, CaptureContext, CaptureSource } from "@gonnakeepthis/core";

export { DEFAULT_READS } from "@gonnakeepthis/ai";

/**
 * Which keeps an AI outside this device may read.
 *
 * Two things decide, and nothing else: the list of sources the person
 * switched on (a setting, so it covers every keep from a source, old and
 * new), and the person's own "not for AI" on a keep. The question is asked
 * when something is about to be sent, never stored on the keep.
 *
 * An engine that stays on this device (the browser's own model, a server on
 * the person's network) is not asked: nothing leaves.
 */

/** A row of the reading list. */
export interface ReadSource {
  /** Stored in the setting: "reddit", "bluesky", "chats", "files", or "site:<host>". */
  id: string;
  /** As the list names it. */
  name: string;
}


const CHATS: ReadSource = { id: "chats", name: "Chats" };
const FILES: ReadSource = { id: "files", name: "Your files" };
const REDDIT: ReadSource = { id: "reddit", name: "Reddit" };
const BLUESKY: ReadSource = { id: "bluesky", name: "Bluesky" };

/** Sites that are conversations between people who chose each other: one row, "Chats". */
const CHAT_HOSTS = [
  "web.whatsapp.com",
  "whatsapp.com",
  "web.telegram.org",
  "discord.com",
  "discordapp.com",
  "slack.com",
  "messenger.com",
  "teams.microsoft.com",
  "teams.live.com",
  "chat.google.com",
  "messages.google.com",
  "signal.org",
  "web.skype.com",
  "element.io",
  "matrix.to",
  "web.wechat.com",
  "line.me",
  "chat.reddit.com",
  "mail.google.com",
  "outlook.live.com",
  "outlook.office.com",
  "mail.proton.me",
  "mail.yahoo.com",
];

/**
 * Corners of otherwise open sites that only some people see: message pages.
 * A keep from one is never read by itself, even with its source switched on.
 * It only ever blocks, and the person cannot edit it.
 */
const CLOSED_PATHS: ReadonlyArray<{ host: RegExp; path: RegExp }> = [
  { host: /(^|\.)reddit\.com$/, path: /^\/(message|chat)(\/|$)/ },
  { host: /(^|\.)(x|twitter)\.com$/, path: /^\/(messages|i\/chat)(\/|$)/ },
  { host: /(^|\.)instagram\.com$/, path: /^\/direct(\/|$)/ },
  { host: /(^|\.)facebook\.com$/, path: /^\/messages(\/|$)/ },
  { host: /(^|\.)bsky\.app$/, path: /^\/messages(\/|$)/ },
  { host: /(^|\.)linkedin\.com$/, path: /^\/messaging(\/|$)/ },
  { host: /(^|\.)tumblr\.com$/, path: /^\/messaging(\/|$)/ },
  { host: /(^|\.)twitch\.tv$/, path: /^\/messages(\/|$)/ },
];

const under = (host: string, list: readonly string[]) => list.some((h) => host === h || host.endsWith(`.${h}`));

function urlOf(source: Pick<CaptureSource, "permalink">): URL | undefined {
  try {
    return new URL(source.permalink);
  } catch {
    return undefined;
  }
}

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** The row of the reading list a place belongs to. */
export function sourceOf(source: Pick<CaptureSource, "site" | "permalink" | "community">): ReadSource {
  if (source.site === "import") return FILES;
  const url = urlOf(source);
  const host = url && /^https?:$/.test(url.protocol) ? bare(url.hostname) : undefined;
  // A chat is a chat whichever way the keep was made there.
  if (host && under(host, CHAT_HOSTS)) return CHATS;
  if (source.site === "reddit") return REDDIT;
  if (source.site === "bluesky") return BLUESKY;
  if (source.site === "web") {
    // Reddit and Bluesky kept with the right-click menu are still Reddit and Bluesky.
    if (host && under(host, ["reddit.com"])) return REDDIT;
    if (host && under(host, ["bsky.app"])) return BLUESKY;
    // A page that is no web address (a file opened in the browser) is the person's own.
    if (url && !host) return FILES;
    const named = host ?? (source.community ? bare(source.community) : undefined);
    return named ? { id: `site:${named}`, name: named } : FILES;
  }
  return { id: source.site, name: source.site };
}

/**
 * The pages of the sources that are switched on, as match patterns: where a
 * keep would be read, so where "not for AI" is a choice at the moment of keeping.
 */
export function pagesOf(on: readonly string[]): string[] {
  const hosts = (list: readonly string[]) => list.map((h) => `*://*.${h}/*`);
  return on.flatMap((id) => {
    if (id === REDDIT.id) return hosts(["reddit.com"]);
    if (id === BLUESKY.id) return hosts(["bsky.app"]);
    if (id === CHATS.id) return hosts(CHAT_HOSTS);
    // One site is one host: a subdomain is its own row of the list.
    if (id.startsWith("site:") && /^[a-z0-9.-]+$/.test(id.slice(5))) return [`*://${id.slice(5)}/*`, `*://www.${id.slice(5)}/*`];
    return [];
  });
}

/** The place is one only some people can see: the site said so when it was kept, or its address is a message page. */
export function isClosed(source: Pick<CaptureSource, "permalink" | "closed">): boolean {
  if (source.closed) return true;
  const url = urlOf(source);
  if (!url) return false;
  const host = bare(url.hostname);
  return CLOSED_PATHS.some((c) => c.host.test(host) && c.path.test(url.pathname));
}

export type NotRead =
  /** The person marked it not for AI. Nothing lifts this but the person. */
  | "marked"
  /** Every place it was kept from is a closed corner of a site. */
  | "closed"
  /** No place it was kept from is switched on. */
  | "off";

export type Verdict =
  | { read: true }
  | {
      read: false;
      why: NotRead;
      /** The row of the reading list that would have to be on, for the line that says why. */
      source: ReadSource;
    };

type Place = { source: CaptureSource; context: CaptureContext };

const placesOf = (c: Capture): Place[] => [{ source: c.source, context: c.context }, ...c.sightings];

const reads = (on: ReadonlySet<string>) => (p: Place) => on.has(sourceOf(p.source).id) && !isClosed(p.source);

export interface JudgeOptions {
  /** The person pressed for this one keep: the press is the yes, whatever its source. Never lifts their own mark. */
  asked?: boolean;
}

/**
 * Whether an AI outside this device may be sent this keep now. In order:
 * marked, never; pressed for, yes; then yes only when at least one place it
 * was kept from is switched on and is not a closed corner.
 */
export function judge(capture: Capture, on: ReadonlySet<string> | readonly string[], options: JudgeOptions = {}): Verdict {
  const set = on instanceof Set ? (on as ReadonlySet<string>) : new Set(on as readonly string[]);
  const source = sourceOf(capture.source);
  if (capture.user.notForAi) return { read: false, why: "marked", source };
  if (options.asked) return { read: true };
  const places = placesOf(capture);
  if (places.some(reads(set))) return { read: true };
  // Closed says more than off, but only when switching the source on would not help.
  const open = places.filter((p) => !isClosed(p.source));
  return { read: false, why: open.length ? "off" : "closed", source: sourceOf((open[0] ?? places[0]!).source) };
}

/**
 * The keep as an AI outside this device may see it, or undefined when it may
 * not see it at all. The picture goes with the words of the places that are
 * switched on, and with nothing from any other place: not its text, not the
 * name of the community or folder.
 */
export function asSent(capture: Capture, on: ReadonlySet<string> | readonly string[], options: JudgeOptions = {}): Capture | undefined {
  const set = on instanceof Set ? (on as ReadonlySet<string>) : new Set(on as readonly string[]);
  if (!judge(capture, set, options).read) return undefined;
  const ok = reads(set);
  const [own, ...others] = placesOf(capture) as [Place, ...Place[]];
  const sightings = capture.sightings.filter(ok);
  if (ok(own)) return sightings.length === capture.sightings.length ? capture : { ...capture, sightings };
  // Its own place stays here; a switched-on place it was also seen in speaks for it.
  const first = others.find(ok);
  if (first) return { ...capture, source: { ...first.source, originalMediaUrl: capture.source.originalMediaUrl }, context: first.context, sightings: sightings.filter((s) => s !== first) };
  // Pressed for: the picture alone.
  const { community: _c, author: _a, ...where } = capture.source;
  return { ...capture, source: where, context: { replies: [] }, sightings: [] };
}

export interface SourceRow extends ReadSource {
  /** Keeps whose own place is this source. */
  count: number;
  on: boolean;
}

const ORDER = [REDDIT.id, BLUESKY.id, CHATS.id, FILES.id];

/**
 * The reading list, built from the library: Reddit, chats and the person's
 * files always, every other site once something was kept from it. Counts are
 * by a keep's own place; a keep the person marked counts for no source.
 */
export function sourceRows(captures: Iterable<Pick<Capture, "source" | "user">>, on: readonly string[]): SourceRow[] {
  const rows = new Map<string, SourceRow>();
  const row = (s: ReadSource) => {
    let r = rows.get(s.id);
    if (!r) rows.set(s.id, (r = { ...s, count: 0, on: on.includes(s.id) }));
    return r;
  };
  for (const s of [REDDIT, CHATS, FILES]) row(s);
  for (const c of captures) {
    const r = row(sourceOf(c.source));
    if (!c.user.notForAi) r.count++;
  }
  const rank = (r: SourceRow) => (ORDER.includes(r.id) ? ORDER.indexOf(r.id) : ORDER.length);
  return [...rows.values()].sort((a, b) => rank(a) - rank(b) || b.count - a.count || a.name.localeCompare(b.name));
}

/** Keeps a source holds that would be read once it is switched on: not marked, not from a closed corner, not read by this provider yet. */
export function unreadFrom(captures: Iterable<Capture>, id: string, readBy: (c: Capture) => boolean): Capture[] {
  const out: Capture[] = [];
  for (const c of captures) if (!readBy(c) && judge(c, [id]).read) out.push(c);
  return out;
}

/**
 * Keeps a "read what is not read yet" would send now: not read by this
 * provider, and (for an AI that is somewhere else) from a source that is
 * switched on and not marked.
 */
export function unreadNow(captures: Iterable<Capture>, on: readonly string[], readBy: (c: Capture) => boolean, leaves = true): Capture[] {
  const set = new Set(on);
  const out: Capture[] = [];
  for (const c of captures) if (!readBy(c) && (!leaves || judge(c, set).read)) out.push(c);
  return out;
}

/** Whether a tagging connection is asked at all: one that stays on this device or the person's network reads everything. */
export const leavesDevice = (connection: string | undefined): boolean => connection !== "local" && connection !== "device";
